import { LEAVING_CHANNEL } from "@/shared/leaving";
import { UNSAVED_FILES_CHANNEL } from "@/shared/unsaved-files";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ main: undefined as EventEmitter | undefined }));

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  ipc.main = new Emitter();
  return { ipcMain: ipc.main };
});
vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const { finishBeforeLeaving, serveLeaving, unsavedFilesIn } =
  await import("./finish-before-leaving");
serveLeaving();

/**
 * A window that answers each ask after `answerMs`, or never, whose page has
 * started, and is still loading an image or so where `isLoading`.
 */
function windowAnswering(
  id: number,
  answerMs: number | null,
  {
    hasStarted = true,
    isLoading = false,
    unsaved,
  }: { hasStarted?: boolean; isLoading?: boolean; unsaved?: string[] } = {},
) {
  const contents = Object.assign(new EventEmitter(), {
    id,
    isCrashed: () => false,
    isDestroyed: () => false,
    isLoadingMainFrame: () => isLoading,
    send: (channel: string, token: unknown) => {
      expect(channel).toBe(
        unsaved ? UNSAVED_FILES_CHANNEL.ask : LEAVING_CHANNEL.ask,
      );
      if (answerMs !== null) {
        setTimeout(() => {
          ipc.main?.emit(
            unsaved ? UNSAVED_FILES_CHANNEL.answer : LEAVING_CHANNEL.done,
            { sender: { id } },
            token,
            unsaved && { areSavesUnderWay: false, paths: unsaved },
          );
        }, answerMs);
      }
    },
  });
  if (hasStarted) {
    ipc.main?.emit(LEAVING_CHANNEL.ready, { sender: contents });
  }
  return contents;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("settles once every window has answered", async () => {
  let settled = false;
  const finishing = finishBeforeLeaving(
    // The calls only reach `send`, `id`, `isCrashed`, `isDestroyed` and the events.
    [windowAnswering(1, 10), windowAnswering(2, 50)] as never,
    { deadlineMs: 1000 },
  ).then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(20);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(40);
  expect(settled).toBe(true);
  await finishing;
  expect(ipc.main?.listenerCount(LEAVING_CHANNEL.done)).toBe(0);
});

it("goes on at the deadline without a window that never answers", async () => {
  let settled = false;
  void finishBeforeLeaving(
    [windowAnswering(1, 10), windowAnswering(2, null)] as never,
    { deadlineMs: 1000 },
  ).then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
});

it("goes on without waiting for a window whose page goes while it is asked", async () => {
  let settled = false;
  const gone = windowAnswering(2, null);
  void finishBeforeLeaving([windowAnswering(1, 10), gone] as never, {
    deadlineMs: 1000,
  }).then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(20);
  expect(settled).toBe(false);
  gone.emit("render-process-gone");
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
  expect(gone.listenerCount("render-process-gone")).toBe(0);
});

it("waits for a window whose page has started and is still loading", async () => {
  let settled = false;
  void finishBeforeLeaving(
    [windowAnswering(1, 10, { isLoading: true })] as never,
    { deadlineMs: 1000 },
  ).then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(9);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
});

it("goes on without waiting for a window whose page has not started", async () => {
  let settled = false;
  void finishBeforeLeaving(
    [
      windowAnswering(1, 10),
      windowAnswering(2, null, { hasStarted: false }),
    ] as never,
    { deadlineMs: 1000 },
  ).then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(10);
  expect(settled).toBe(true);
});

it("names each window's unsaved files once, and says where a window did not answer", async () => {
  const answering = [
    windowAnswering(1, 10, { unsaved: ["/Garden/beds.md"] }),
    windowAnswering(2, 20, { unsaved: ["/Garden/beds.md", "/Garden/a.csv"] }),
  ];
  const all = unsavedFilesIn(answering as never, { saves: true });
  await vi.advanceTimersByTimeAsync(20);
  expect(await all).toEqual({
    areSavesUnderWay: false,
    isComplete: true,
    paths: ["/Garden/beds.md", "/Garden/a.csv"],
  });

  const some = unsavedFilesIn(
    [...answering, windowAnswering(3, null, { unsaved: [] })] as never,
    { saves: false },
  );
  await vi.runAllTimersAsync();
  expect((await some).isComplete).toBe(false);
});
