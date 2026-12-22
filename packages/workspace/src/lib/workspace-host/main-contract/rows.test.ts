import { createRouterClient } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { DocumentChangedError } from "../../document-changed-error";
import { overPort, serveOnPort } from "../link";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { type Notice } from "./notices";
import { rowsFromMain, rowTable, serveRows } from "./rows";

/** A config of the shapes main's rows take: calls, a stream, bytes, signals, a group and a notice. */
interface Toy {
  add(a: number, b: number): Promise<number>;
  bytes(): Promise<Buffer>;
  count(to: number, signal: AbortSignal): Promise<AsyncIterable<number>>;
  group: { echo(value: string): Promise<string> };
  judged(url: string): Promise<void>;
  missing?: () => Promise<void>;
  note(text: string): void;
  wait(options?: { signal?: AbortSignal }): Promise<void>;
}

const toyRows = rowTable<Toy>()({
  add: "call",
  bytes: "call",
  count: "stream",
  group: { echo: "call" },
  judged: "call",
  missing: "call",
  note: "notice",
  wait: "call",
});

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

  it("takes only a kind each function's own type can cross as", () => {
    interface Shapes {
      events(): Promise<AsyncIterable<number>>;
      flag(): boolean;
      load(): Promise<number>;
      note(text: string): void;
    }
    const table = rowTable<Shapes>();

    // @ts-expect-error A value answered at once is read from main's state, never called.
    table({ flag: "call" });
    // @ts-expect-error A promise is waited on, never told one way.
    table({ load: "notice" });
    // @ts-expect-error A stream's items cross one by one, never as one answer.
    table({ events: "call" });
    // @ts-expect-error What `note` answers is nothing to wait for.
    table({ note: "call" });
    expect(
      table({ events: "stream", load: "call", note: "notice" }),
    ).toBeDefined();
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
