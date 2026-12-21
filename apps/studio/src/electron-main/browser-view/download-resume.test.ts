import type { DownloadItem } from "electron";

import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resumeWhenDropped } from "./download-resume";
import { ONLINE_CHECK_MS } from "./failed-load-retry";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function dropped({ online = true }: { online?: boolean } = {}) {
  const emitter = new EventEmitter();
  const state = { canResume: true, online, paused: false, received: 0 };
  const resume = vi.fn();
  const item = Object.assign(emitter, {
    canResume: () => state.canResume,
    getReceivedBytes: () => state.received,
    isPaused: () => state.paused,
    resume,
  });
  // A plain emitter stands in for Electron's, whose `on` is typed per event.
  resumeWhenDropped(item as unknown as DownloadItem, {
    clearTimer: clearTimeout,
    isOnline: () => state.online,
    setTimer: setTimeout,
  });
  const interrupt = () => {
    emitter.emit("updated", {}, "interrupted");
  };
  const progress = (bytes: number) => {
    state.received = bytes;
    emitter.emit("updated", {}, "progressing");
  };
  return { emitter, interrupt, progress, resume, state };
}

describe("resumeWhenDropped", () => {
  it("resumes on the failed page's schedule, starting over once bytes arrive", () => {
    const { interrupt, progress, resume } = dropped();

    interrupt();
    vi.advanceTimersByTime(1000);
    expect(resume).toHaveBeenCalledTimes(1);

    // Resumed with nothing gained, then dropped again: the next wait is 5s.
    progress(0);
    interrupt();
    vi.advanceTimersByTime(4999);
    expect(resume).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(resume).toHaveBeenCalledTimes(2);

    // Bytes arrived: the count starts over at 1s.
    progress(4096);
    interrupt();
    vi.advanceTimersByTime(1000);
    expect(resume).toHaveBeenCalledTimes(3);
  });

  it("waits for the computer to be online", () => {
    const { interrupt, resume, state } = dropped({ online: false });

    interrupt();
    vi.advanceTimersByTime(1000 + ONLINE_CHECK_MS * 3);
    expect(resume).not.toHaveBeenCalled();

    state.online = true;
    vi.advanceTimersByTime(ONLINE_CHECK_MS);
    expect(resume).toHaveBeenCalledOnce();
  });

  it("leaves a download the person paused or Chromium can't resume", () => {
    const paused = dropped();
    paused.state.paused = true;
    paused.interrupt();
    const unresumable = dropped();
    unresumable.state.canResume = false;
    unresumable.interrupt();

    vi.advanceTimersByTime(60_000);
    expect(paused.resume).not.toHaveBeenCalled();
    expect(unresumable.resume).not.toHaveBeenCalled();
  });

  it("stops once the download ends", () => {
    const { emitter, interrupt, resume } = dropped();

    interrupt();
    emitter.emit("done", {}, "cancelled");
    vi.advanceTimersByTime(60_000);
    expect(resume).not.toHaveBeenCalled();
  });
});
