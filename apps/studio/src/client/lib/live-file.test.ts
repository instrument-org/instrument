import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { finishAllBeforeLeaving } from "./before-leaving";
import { createDiskQueue, createSaveQueue, flushOnLeave } from "./live-file";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
// The log reaches the main process through the window, which a node test has none of.
vi.mock("@/client/lib/logger", () => ({ logger: { error: vi.fn() } }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("saves what a save scheduled before a flush settles", async () => {
  const writes: string[] = [];
  let conflicted = false;
  const saves = createSaveQueue({
    label: "test",
    onStatus: vi.fn(),
    save: () => {
      if (!conflicted) {
        // The file changed underneath: merge, then save again shortly.
        conflicted = true;
        writes.push("conflict");
        saves.schedule(100);
        return Promise.resolve();
      }
      writes.push("merged");
      return Promise.resolve();
    },
  });

  saves.schedule();
  // An editor closing: flush, then cancel whatever is still scheduled.
  await saves.flush();
  saves.cancel();
  await vi.runAllTimersAsync();

  expect(writes).toEqual(["conflict", "merged"]);
  expect(await saves.idle()).toBe(true);
});

it("tries a failed save once more when its editor closes", async () => {
  const save = vi
    .fn(() => Promise.resolve())
    .mockRejectedValueOnce(new Error("the disk is away"));
  const saves = createSaveQueue({ label: "test", onStatus: vi.fn(), save });
  saves.schedule();
  await vi.runAllTimersAsync();
  expect(save).toHaveBeenCalledOnce();

  await saves.flush();
  expect(save).toHaveBeenCalledTimes(2);
  // That one landed, so a later flush has nothing to write.
  await saves.flush();
  expect(save).toHaveBeenCalledTimes(2);
});

it("says a failure once, and not at all where the close asking tells of it", async () => {
  const onStatus = vi.fn();
  const saves = createSaveQueue({
    label: "test",
    onStatus,
    save: () => Promise.reject(new Error("read-only")),
  });
  const told = () =>
    onStatus.mock.calls
      .splice(0)
      .flatMap(([status, , isTold]) => (status === "error" ? [isTold] : []));
  saves.schedule();
  await vi.runAllTimersAsync();
  // The caret leaving the editor tries it again.
  await saves.flush();
  expect(told()).toEqual([false, true]);

  saves.schedule();
  await saves.flush({ isAsking: true });
  expect(told()).toEqual([true]);

  // The editor goes, and the changes with it.
  await saves.flush({ isLast: true });
  expect(told()).toEqual([false]);
});

it("says nothing of a save that fails after its changes were let go", async () => {
  const onStatus = vi.fn();
  let fail = (_: Error) => {};
  const saves = createSaveQueue({
    label: "test",
    onStatus,
    save: () => new Promise((_, reject) => (fail = reject)),
  });
  saves.schedule();
  await vi.runAllTimersAsync();
  saves.discard();
  const last = saves.flush({ isLast: true });
  fail(new Error("read-only"));
  await last;
  expect(onStatus.mock.lastCall).toEqual(["error", "read-only", true]);
});

it("runs a disk queue's tasks in order and goes on past one that throws", async () => {
  const ran: string[] = [];
  const onError = vi.fn();
  const disk = createDiskQueue({ label: "test", onError });
  void disk.run(() => {
    ran.push("load");
    return Promise.resolve();
  });
  void disk.run(() => Promise.reject(new Error("could not write")));
  void disk.run(() => {
    ran.push("stop");
    return Promise.resolve();
  });
  await disk.settled();
  expect(ran).toEqual(["load", "stop"]);
  expect(onError).toHaveBeenCalledWith("could not write");
});

it("covers a read queued while one already waits", async () => {
  const disk = createDiskQueue({ label: "test" });
  const read = vi.fn(() => Promise.resolve());
  disk.pull(read);
  disk.pull(read);
  await disk.settled();
  expect(read).toHaveBeenCalledOnce();
});

it("writes a scheduled save before the app quits, and again at a quit after one called off", async () => {
  vi.stubGlobal("document", new EventTarget());
  let text = "";
  const writes: string[] = [];
  const saves = createSaveQueue({
    label: "test",
    onStatus: vi.fn(),
    save: () => {
      writes.push(text);
      return Promise.resolve();
    },
  });
  const stop = flushOnLeave(saves.flush);

  text = "typed just before";
  saves.schedule();
  await finishAllBeforeLeaving();
  expect(writes).toEqual(["typed just before"]);

  // The quit was called off, and the person typed on.
  text = "typed after";
  saves.schedule();
  await finishAllBeforeLeaving();
  expect(writes).toEqual(["typed just before", "typed after"]);

  // The editor closed.
  stop();
  saves.schedule();
  await finishAllBeforeLeaving();
  expect(writes).toHaveLength(2);
  saves.cancel();
  vi.unstubAllGlobals();
});
