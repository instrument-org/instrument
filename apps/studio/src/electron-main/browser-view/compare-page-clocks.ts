import { type PageReading } from "@instrument-org/workspace/electron";
import { type BrowserService } from "@instrument-org/workspace/workspace-host-protocol";
import { noop } from "radashi";

import { captureServerException } from "../lib/capture-server-exception";
import { onHostEnd, onHostStarted } from "../lib/workspace-host-runs";
import { log } from "./log";
import { createPageClockComparison } from "./page-clock-comparison";
import { startPageClocks } from "./page-clocks";

let comparison: ReturnType<typeof createPageClockComparison> | undefined;

/**
 * Starts main's clocks beside the host's and compares the two
 * (`createPageClockComparison`). The host's acts are the ones carried out:
 * main's clocks only say here what they would do, and log nothing of it.
 */
export function comparePageClocks({
  ask,
}: {
  /** Where the running host has every page; handed in, since what serves the host reaches this file and may not ask it (`HOST_LOOP_EXCEPTIONS`). */
  ask: () => Promise<PageReading | undefined>;
}) {
  const clocks = startPageClocks({
    discard: (targetId) => comparison?.mainActs("close", targetId),
    log: { info: noop, warn: noop },
    sleep: (targetId) => comparison?.mainActs("sleep", targetId),
  });
  const started = createPageClockComparison({
    ask,
    failed: captureServerException,
    log: (line) => {
      log.info(line);
    },
    read: clocks.reading,
  });
  comparison = started;
  onHostStarted(started.hostStarted);
  onHostEnd(started.hostEnded);
  // On process exit, which every way of quitting ends in.
  process.on("exit", started.logTotals);
}

/** The browser as the host's link reaches it, with each act of the host's clocks told to the comparison before it is carried out. */
export function withHostClocksCompared(
  browser: BrowserService,
): BrowserService {
  const { discardTarget, memoryLevel, sleepGuest } = browser;
  return {
    ...browser,
    discardTarget: (targetId) => {
      comparison?.hostActs("close", targetId);
      return discardTarget(targetId);
    },
    ...(memoryLevel && {
      memoryLevel: async () => {
        const level = await memoryLevel();
        comparison?.hostReadLevel(level);
        return level;
      },
    }),
    sleepGuest: (targetId) => {
      comparison?.hostActs("sleep", targetId);
      sleepGuest(targetId);
    },
  };
}
