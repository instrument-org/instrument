import type { DownloadItem } from "electron";

import { ONLINE_CHECK_MS, retryDelayMs } from "./failed-load-retry";

type Timer = ReturnType<typeof setTimeout>;

export interface DownloadResumeDeps {
  clearTimer: (timer: Timer) => void;
  isOnline: () => boolean;
  setTimer: (run: () => void, delay: number) => Timer;
}

/**
 * A download the network dropped resumes by itself, as a page that failed to
 * load reloads (`failed-load-retry.ts`, whose schedule it keeps). Chromium
 * resumes a dropped transfer itself five times (`kMaxAutoResumeAttempts`)
 * and then waits for the person to press Resume, which Chrome shows; past
 * those this resumes it after 1s, 5s, 30s, 1m, 5m, 10m and then every 30m
 * while the computer is online, the count starting over once bytes arrive
 * again. Only a download Chromium can resume from where it stopped
 * (`canResume`), and never one the person paused.
 */
export function resumeWhenDropped(
  item: Pick<
    DownloadItem,
    "canResume" | "getReceivedBytes" | "isPaused" | "on" | "once" | "resume"
  >,
  deps: DownloadResumeDeps,
) {
  let attempts = 0;
  let received = item.getReceivedBytes();
  let timer: Timer | undefined;
  const stop = () => {
    if (timer !== undefined) {
      deps.clearTimer(timer);
      timer = undefined;
    }
  };
  const resume = () => {
    timer = undefined;
    if (item.isPaused() || !item.canResume()) {
      return;
    }
    if (!deps.isOnline()) {
      timer = deps.setTimer(resume, ONLINE_CHECK_MS);
      return;
    }
    attempts += 1;
    item.resume();
  };
  item.on("updated", (_event, state) => {
    if (state === "interrupted") {
      if (timer === undefined && !item.isPaused() && item.canResume()) {
        timer = deps.setTimer(resume, retryDelayMs(attempts));
      }
      return;
    }
    stop();
    if (item.getReceivedBytes() > received) {
      attempts = 0;
    }
    received = item.getReceivedBytes();
  });
  item.once("done", stop);
}
