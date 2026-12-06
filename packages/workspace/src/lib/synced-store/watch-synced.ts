import ms from "ms";

import { lookWhileInFront } from "../in-front";
import { type SyncedDomain } from "./domains";
import { isSyncedFileName } from "./synced-record";
import { watchDevices } from "./watch-devices";

const SETTLE_MS = ms("250 milliseconds");
// The longest a look waits for changes to settle, so changes that keep coming
// (a sync tool downloading many records, rapid writes here) are still read.
const MAX_WAIT_MS = ms("1 second");

/**
 * Calls `look` whenever any device's file of the domain may have changed,
 * until the stop it answers is called: after a burst of watch events settles,
 * or a second into one that does not, and by the rule of `in-front.ts` for a
 * change the watch missed. `look` finds out what changed, if anything did.
 */
export function watchSynced({
  devicesDir,
  domain,
  look,
  onError = () => undefined,
  platform = process.platform,
  settleMs = SETTLE_MS,
}: {
  devicesDir: string;
  domain: SyncedDomain;
  look: () => void;
  onError?: (error: unknown) => void;
  platform?: NodeJS.Platform;
  settleMs?: number;
}): () => void {
  let settleTimer: NodeJS.Timeout | undefined;
  let waitingSince: number | undefined;
  const stopWatch = watchDevices({
    devicesDir,
    isOurs: (name) => isSyncedFileName(name, domain),
    onChange: () => {
      clearTimeout(settleTimer);
      waitingSince ??= Date.now();
      const left = waitingSince + MAX_WAIT_MS - Date.now();
      settleTimer = setTimeout(
        () => {
          waitingSince = undefined;
          look();
        },
        Math.max(0, Math.min(settleMs, left)),
      );
    },
    onError,
    persistent: false,
    platform,
  });
  const stopLooking = lookWhileInFront(look);
  return () => {
    clearTimeout(settleTimer);
    stopWatch();
    stopLooking();
  };
}
