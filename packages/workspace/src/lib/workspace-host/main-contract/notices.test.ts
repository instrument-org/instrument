import { os, type } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { overPort, serveOnPort } from "../link";
import { applyNotices, type Notice, noticeLane } from "./notices";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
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
