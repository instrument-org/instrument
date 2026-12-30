import { createRouterClient, os, type } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { DocumentChangedError } from "../document-changed-error";
import {
  applyNotices,
  noticeLane,
  rowBeingAnswered,
  rowsFromMain,
  serveRows,
} from "./crossing";
import { overPort, serveOnPort } from "./link";
import { type Notice, type RowTable } from "./protocol";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";

/** A config of the shapes main's rows take: calls, an answer as JSON text, a stream, bytes, signals, a group and a notice. */
interface Toy {
  add(a: number, b: number): Promise<number>;
  answer(found: boolean): Promise<undefined | { nodes: { name: string }[] }>;
  bytes(): Promise<Buffer>;
  count(to: number, signal: AbortSignal): Promise<AsyncIterable<number>>;
  group: { echo(value: string): Promise<string> };
  judged(url: string): Promise<void>;
  missing?: () => Promise<void>;
  note(text: string): void;
  wait(options?: { signal?: AbortSignal }): Promise<void>;
}

const toyRows = {
  add: "call",
  answer: "json",
  bytes: "call",
  count: "stream",
  group: { echo: "call" },
  judged: "call",
  missing: "call",
  note: "notice",
  wait: "call",
} as const satisfies RowTable<Toy>;

/** A `Toy` that notes the signals its calls were given. */
function makeToy() {
  const signals: AbortSignal[] = [];
  const untilAborted = (signal: AbortSignal | undefined) =>
    new Promise<never>((_, reject) => {
      signal?.addEventListener("abort", () => {
        reject(signal.reason as Error);
      });
    });
  const toy: Toy = {
    add: (a, b) => Promise.resolve(a + b),
    answer: (found) =>
      Promise.resolve(
        found ? { nodes: [{ name: "Heading" }, { name: "Link" }] } : undefined,
      ),
    bytes: () => Promise.resolve(Buffer.from([1, 2, 3])),
    count: (to, signal) => {
      signals.push(signal);
      // An iterable that is not itself an iterator, as the browser's events are.
      const items: AsyncIterable<number> = {
        [Symbol.asyncIterator]: async function* () {
          for (let at = 1; at <= to; at++) {
            yield at;
          }
          await untilAborted(signal);
        },
      };
      return Promise.resolve(items);
    },
    group: { echo: (value) => Promise.resolve(`${value} back`) },
    judged: (url) => Promise.reject(new DocumentChangedError(`now at ${url}`)),
    note: () => undefined,
    wait: (options) => {
      if (options?.signal) {
        signals.push(options.signal);
      }
      return untilAborted(options?.signal);
    },
  };
  return { signals, toy };
}

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** `toy`'s rows served over a node MessageChannel, and the host's side of them. */
function overAPort(toy: Toy) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveRows(toyRows, toy),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const said: Notice[] = [];
  const rows = rowsFromMain<Toy, typeof toyRows>(toyRows, client, (notice) => {
    said.push(notice);
    return Promise.resolve();
  });
  return { rows, said };
}

describe("the row being answered", () => {
  it("is each call's own through all it waits on, and none once it has answered", async () => {
    const { toy } = makeToy();
    const seen: (string | undefined)[] = [];
    let leftRunning: Promise<string | undefined> = Promise.resolve("not run");
    const { rows } = overAPort({
      ...toy,
      add: async (a, b) => {
        await rows.group.echo("called meanwhile");
        await new Promise<void>((resolve) => {
          setTimeout(() => {
            seen.push(rowBeingAnswered());
            resolve();
          }, 0);
        });
        leftRunning = (async () => {
          seen.push(rowBeingAnswered());
          await afterwards;
          return rowBeingAnswered();
        })();
        return a + b;
      },
      group: {
        echo: (value) => {
          seen.push(rowBeingAnswered());
          return Promise.resolve(value);
        },
      },
    });
    let answered: () => void = () => undefined;
    const afterwards = new Promise<void>((resolve) => {
      answered = resolve;
    });

    await rows.add(2, 3);
    answered();

    expect(seen).toEqual(["group.echo", "add", "add"]);
    expect(await leftRunning).toBeUndefined();
    expect(rowBeingAnswered()).toBeUndefined();
  });

  it("is none once the host has given up on the call", async () => {
    const { signals, toy } = makeToy();
    const abort = new AbortController();
    const seen: (string | undefined)[] = [];
    const { rows } = overAPort({
      ...toy,
      wait: async (options) => {
        seen.push(rowBeingAnswered());
        await toy.wait(options).catch(() => undefined);
        seen.push(rowBeingAnswered());
      },
    });

    const waiting = rows.wait({ signal: abort.signal });
    await expect.poll(() => signals.length).toBe(1);
    abort.abort(new Error("gave up"));
    await expect(waiting).rejects.toThrow("gave up");
    await expect.poll(() => seen).toEqual(["wait", undefined]);
  });
});

describe("rows main serves the host", () => {
  it("answers each call over a port as the function does in process", async () => {
    const { toy } = makeToy();
    const { rows } = overAPort(toy);

    expect(await rows.add(2, 3)).toBe(await toy.add(2, 3));
    expect(await rows.group.echo("hi")).toBe(await toy.group.echo("hi"));
  });

  it("answers bytes as a Buffer", async () => {
    const { toy } = makeToy();
    const { rows } = overAPort(toy);

    const bytes = await rows.bytes();
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect(bytes).toEqual(await toy.bytes());
  });

  it("answers a json row through its answer's JSON text", async () => {
    const { toy } = makeToy();
    const { rows } = overAPort(toy);
    // `serveRows` answers any router, whose client no procedure types.
    const served = createRouterClient(serveRows(toyRows, toy)) as unknown as {
      answer: (input: { args: unknown[]; signals: [] }) => Promise<unknown>;
    };

    expect(await served.answer({ args: [true], signals: [] })).toBe(
      JSON.stringify(await toy.answer(true)),
    );
    expect(await rows.answer(true)).toEqual(await toy.answer(true));
    expect(await rows.answer(false)).toBeUndefined();
  });

  it("streams what the function yields, and aborts it with the call's signal", async () => {
    const { signals, toy } = makeToy();
    const { rows } = overAPort(toy);
    const abort = new AbortController();

    const counted: number[] = [];
    for await (const at of await rows.count(3, abort.signal)) {
      counted.push(at);
      if (at === 3) {
        break;
      }
    }
    expect(counted).toEqual([1, 2, 3]);
    abort.abort();
    await expect.poll(() => signals[0]?.aborted).toBe(true);
  });

  it("hands an options argument's signal over as the call's own", async () => {
    const { signals, toy } = makeToy();
    const { rows } = overAPort(toy);
    const abort = new AbortController();

    const waiting = rows.wait({ signal: abort.signal });
    await expect.poll(() => signals.length).toBe(1);
    abort.abort(new Error("gave up"));

    await expect(waiting).rejects.toThrow("gave up");
    await expect.poll(() => signals[0]?.aborted).toBe(true);
  });

  it("throws what main's function threw, as its own class", async () => {
    const { toy } = makeToy();
    const { rows } = overAPort(toy);

    await expect(rows.judged("https://example.com/")).rejects.toBeInstanceOf(
      DocumentChangedError,
    );
  });

  it("throws, naming the row, where main has no function for it", async () => {
    const { toy } = makeToy();
    const { rows } = overAPort(toy);

    await expect(rows.missing()).rejects.toThrow("Main has no missing");
  });

  it("tells a notice through the lane, by its row", () => {
    const { toy } = makeToy();
    const { rows, said } = overAPort(toy);

    void rows.note("hello");
    expect(said).toEqual([{ args: ["hello"], row: "note" }]);
  });

  it("takes only a function the owner has, and a kind its own type can cross as", () => {
    interface Shapes {
      events(): Promise<AsyncIterable<number>>;
      flag(): boolean;
      load(): Promise<number>;
      note(text: string): void;
    }
    const refused = [
      // @ts-expect-error A value answered at once is read from main's state, never called.
      { flag: "call" } as const satisfies RowTable<Shapes>,
      // @ts-expect-error A promise is waited on, never told one way.
      { load: "notice" } as const satisfies RowTable<Shapes>,
      // @ts-expect-error A stream's items cross one by one, never as one answer.
      { events: "call" } as const satisfies RowTable<Shapes>,
      // @ts-expect-error What `note` answers is nothing to wait for.
      { note: "call" } as const satisfies RowTable<Shapes>,
      // @ts-expect-error A stream's items are no one answer to write as JSON text.
      { events: "json" } as const satisfies RowTable<Shapes>,
      // @ts-expect-error A table names only what the functions' owner has.
      { gone: "call" } as const satisfies RowTable<Shapes>,
    ];
    expect(refused).toHaveLength(6);
    expect({
      events: "stream",
      load: "call",
      note: "notice",
    } as const satisfies RowTable<Shapes>).toBeDefined();
    expect({ load: "json" } as const satisfies RowTable<Shapes>).toBeDefined();
  });

  it("answers the same in process", async () => {
    const { toy } = makeToy();
    const rows = rowsFromMain<Toy, typeof toyRows>(
      toyRows,
      createRouterClient(serveRows(toyRows, toy)),
      () => Promise.resolve(),
    );

    expect(await rows.add(2, 3)).toBe(5);
    expect(Buffer.isBuffer(await rows.bytes())).toBe(true);
  });
});

/** A tick of the event loop, past every microtask queued before it. */
const nextTick = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

describe("the notice lane", () => {
  it("posts each tick's notices as one batch, after the batch before is answered", async () => {
    const posted: Notice[][] = [];
    let answerFirst: () => void = () => undefined;
    const say = noticeLane({
      failed: () => undefined,
      post: (batch) => {
        posted.push(batch);
        return posted.length === 1
          ? new Promise<void>((resolve) => {
              answerFirst = resolve;
            })
          : Promise.resolve();
      },
    });

    void say({ args: [1], row: "a" });
    void say({ args: [2], row: "b" });
    await nextTick();
    void say({ args: [3], row: "c" });
    await nextTick();
    expect(posted).toEqual([
      [
        { args: [1], row: "a" },
        { args: [2], row: "b" },
      ],
    ]);

    answerFirst();
    await nextTick();
    expect(posted).toEqual([
      [
        { args: [1], row: "a" },
        { args: [2], row: "b" },
      ],
      [{ args: [3], row: "c" }],
    ]);
  });

  it("posts the next batch after one that failed", async () => {
    const failures: unknown[] = [];
    const posted: Notice[][] = [];
    const say = noticeLane({
      failed: (error) => failures.push(error),
      post: (batch) => {
        posted.push(batch);
        return posted.length === 1
          ? Promise.reject(new Error("port closed"))
          : Promise.resolve();
      },
    });

    void say({ args: [], row: "a" });
    await nextTick();
    void say({ args: [], row: "b" });
    await nextTick();

    expect(posted.map((batch) => batch[0]?.row)).toEqual(["a", "b"]);
    expect(failures).toEqual([new Error("port closed")]);
  });

  it("settles each notice once main has applied its batch, or once posting it failed", async () => {
    const answers: { fail: (error: Error) => void; pass: () => void }[] = [];
    const say = noticeLane({
      failed: () => undefined,
      post: () =>
        new Promise<void>((resolve, reject) => {
          answers.push({ fail: reject, pass: resolve });
        }),
    });
    const settled: string[] = [];
    const note = (row: string) => {
      void say({ args: [], row }).then(() => {
        settled.push(row);
      });
    };

    note("a");
    note("b");
    await nextTick();
    note("c");
    await nextTick();
    expect(settled).toEqual([]);

    answers[0]?.pass();
    await nextTick();
    expect(settled).toEqual(["a", "b"]);

    answers[1]?.fail(new Error("port closed"));
    await nextTick();
    expect(settled).toEqual(["a", "b", "c"]);
  });

  it("applies the notices in the order said, across ticks and a port, and the rest of a batch past one that throws", async () => {
    const applied: unknown[] = [];
    const captured: string[] = [];
    const handlers = new Map<string, (...args: unknown[]) => unknown>([
      ["note", (value) => applied.push(value)],
      [
        "fail",
        () => {
          throw new Error("broke");
        },
      ],
    ]);
    const channel = new MessageChannel();
    channels.push(channel);
    serveOnPort(
      {
        post: os.input(type<Notice[]>()).handler(({ input }) => {
          applyNotices(input, handlers, (_error, notice) => {
            captured.push(notice.row);
          });
        }),
      },
      channel.port2,
      {},
    );
    const { client } = overPort<{
      post: (batch: Notice[]) => Promise<void>;
    }>(channel.port1);
    const say = noticeLane({
      failed: () => undefined,
      post: (batch) => client.post(batch),
    });

    void say({ args: [1], row: "note" });
    void say({ args: [], row: "fail" });
    void say({ args: [2], row: "note" });
    await nextTick();
    void say({ args: [3], row: "note" });
    void say({ args: [], row: "unknown" });
    void say({ args: [4], row: "note" });

    await expect.poll(() => applied).toEqual([1, 2, 3, 4]);
    expect(captured).toEqual(["fail", "unknown"]);
  });

  it("posts the rest of a tick's notices past one whose arguments no message can carry", async () => {
    const applied: unknown[] = [];
    const failures: unknown[] = [];
    const handlers = new Map<string, (...args: unknown[]) => unknown>([
      ["note", (value) => applied.push(value)],
    ]);
    const channel = new MessageChannel();
    channels.push(channel);
    serveOnPort(
      {
        post: os.input(type<Notice[]>()).handler(({ input }) => {
          applyNotices(input, handlers, () => undefined);
        }),
      },
      channel.port2,
      {},
    );
    const { client } = overPort<{
      post: (batch: Notice[]) => Promise<void>;
    }>(channel.port1);
    const say = noticeLane({
      failed: (error) => failures.push(error),
      post: (batch) => client.post(batch),
    });

    void say({ args: [1], row: "note" });
    void say({ args: [{ answer: () => 2 }], row: "note" });
    void say({ args: [3], row: "note" });
    await nextTick();
    void say({ args: [4], row: "note" });

    await expect.poll(() => applied).toEqual([1, 3, 4]);
    expect(failures).toEqual([
      expect.objectContaining({ name: "DataCloneError" }),
    ]);
  });
});
