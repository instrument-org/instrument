import { type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WINDOW_CLOSE_CHANNEL } from "@/shared/window-close";

const ipcMain = vi.hoisted(() => ({ emitter: undefined as unknown }));
vi.mock("electron", () => ({
  get ipcMain() {
    return ipcMain.emitter;
  },
}));

const { askBeforeClosing } = await import("./ask-before-closing");

let ipc: EventEmitter;

beforeEach(() => {
  ipc = new EventEmitter();
  ipcMain.emitter = ipc;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function askedWindow({ isLoading }: { isLoading: boolean }) {
  const send = vi.fn((_channel: string, _token: string) => {});
  const contents = Object.assign(new EventEmitter(), {
    id: 7,
    isDestroyed: () => false,
    isLoadingMainFrame: () => isLoading,
    send,
  });
  const settled = vi.fn();
  // `as`: a contents with only what the ask uses.
  void askBeforeClosing(contents as unknown as WebContents).then(settled);
  return {
    answer: (said: string) =>
      ipc.emit(
        WINDOW_CLOSE_CHANNEL.answer,
        { sender: contents },
        send.mock.calls[0]?.[1],
        said,
      ),
    settled,
  };
}

describe("askBeforeClosing", () => {
  it("waits for a busy page's answer, which can be to stay", async () => {
    const { answer, settled } = askedWindow({ isLoading: false });
    await vi.advanceTimersByTimeAsync(5000);
    expect(settled).not.toHaveBeenCalled();
    answer("stay");
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledWith(false);
  });

  it("leaves the person as long as they take once the page is asking them", async () => {
    const { answer, settled } = askedWindow({ isLoading: false });
    await vi.advanceTimersByTimeAsync(5000);
    answer("asking");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).not.toHaveBeenCalled();
  });

  it.each([
    { isLoading: true, within: 1500 },
    { isLoading: false, within: 10_000 },
  ])(
    "closes a window that never answers (loading: $isLoading)",
    async ({ isLoading, within }) => {
      const { settled } = askedWindow({ isLoading });
      await vi.advanceTimersByTimeAsync(within);
      expect(settled).toHaveBeenCalledWith(true);
    },
  );
});
