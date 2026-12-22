import { measureHoldsWith } from "@instrument-org/shared/process-holds";
import { url as inspectorUrl } from "node:inspector";
import { type Worker, type WorkerOptions } from "node:worker_threads";

import { type HostWatchdogData } from "./host-thread-watch";
import {
  HOST_PING_EVERY_MS,
  HOST_UNANSWERED_PINGS_LIMIT,
  HOST_WATCHDOG_NOTE,
} from "./protocol";

/** How often the watchdog looks at the host thread's counter. */
const CHECK_EVERY_MS = 1_000;

/** How long the host's thread is held before the watchdog tells main. */
const NOTE_AFTER_MS = 5_000;

/**
 * How long the host's thread is held before the watchdog takes its stack:
 * well before main's heartbeat kills the host, which is never sooner than
 * its unanswered pings add up to.
 */
const STACK_AFTER_MS =
  HOST_PING_EVERY_MS * HOST_UNANSWERED_PINGS_LIMIT - 10_000;

/**
 * Starts the host's watchdog (`host-thread-watch.ts`) in a worker thread of
 * its own, `host-watchdog-worker.ts` as `createWatchdogWorker` starts it,
 * which tells main of a held thread on stderr and takes its stack before
 * main's heartbeat kills it, and has the time the whole process was
 * held read as `heldMs` from then on. Gives back the beat for the host
 * thread's timer to call. The worker is unref'd, so it never keeps the host
 * from exiting; one that does not start is logged and leaves the host
 * without a watchdog.
 */
export function startHostWatchdog(
  createWatchdogWorker: (options: WorkerOptions) => Worker,
): { beat: () => void } {
  const beats = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);
  const counts = new Int32Array(beats);
  const held = new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT);
  const heldMs = new BigInt64Array(held);
  measureHoldsWith(() => Number(Atomics.load(heldMs, 0)));
  try {
    const worker = createWatchdogWorker({
      name: "host-watchdog",
      workerData: {
        beats,
        checkEveryMs: CHECK_EVERY_MS,
        fd: process.stderr.fd,
        held,
        noteAfterMs: NOTE_AFTER_MS,
        notePrefix: HOST_WATCHDOG_NOTE,
        stackAfterMs: STACK_AFTER_MS,
      } satisfies HostWatchdogData,
    });
    worker.unref();
    worker.on("error", (error) => {
      console.warn(new Error("The host's watchdog stopped", { cause: error }));
    });
  } catch (error) {
    console.warn(
      new Error("Could not start the host's watchdog", { cause: error }),
    );
  }
  return {
    beat: () => {
      Atomics.add(counts, 0, 1);
      Atomics.store(counts, 1, inspectorUrl() === undefined ? 0 : 1);
    },
  };
}
