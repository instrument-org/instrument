import { type CopierClient } from "@instrument-org/workspace/local-records";

/**
 * The quit's end of the workspace's records: this device's last whole files
 * are written in the local copy (`writeLast`: the tab groups as they are,
 * the status as closed), then the copier is given `waitMs` to send them
 * with what else is waiting, and is ended. One written after it ended
 * waits for the next launch to reach the workspace folder.
 */
export async function sendRecordsAndStop(
  copier: Pick<CopierClient, "flushThenStop">,
  writeLast: readonly (() => void)[],
  waitMs: number,
): Promise<void> {
  for (const write of writeLast) {
    write();
  }
  await copier.flushThenStop(waitMs);
}
