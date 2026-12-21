import { spawn } from "node:child_process";

import { isDataless } from "./dataless";

/** How often the file is looked at while its download is waited for. */
const LOOK_EVERY_MS = 20;

/**
 * Downloads a file a cloud service keeps by name only, holding the calling
 * thread until it is here or `timeoutMs` has passed, for a launch step that
 * can't go on without it. Answers whether it is here and how long that took.
 *
 * A process of its own reads the file, which is what downloads it, so a
 * service that never answers holds that process and not this one: a read
 * already waiting on a download can't be called off. It is left to finish
 * past the timeout, so the download goes on for whoever reads the file next.
 */
export function waitForDownload(
  file: string,
  { timeoutMs }: { timeoutMs: number },
): { here: boolean; waitedMs: number } {
  const startedAt = performance.now();
  const waited = () => Math.round(performance.now() - startedAt);
  const reader = spawn("/bin/cat", [file], { stdio: "ignore" });
  // One that couldn't start leaves the file where it is, as a timeout does.
  reader.on("error", () => {});
  reader.unref();
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (isDataless(file)) {
    if (waited() >= timeoutMs) {
      return { here: false, waitedMs: waited() };
    }
    Atomics.wait(sleeper, 0, 0, LOOK_EVERY_MS);
  }
  return { here: true, waitedMs: waited() };
}
