import { measureHoldsWith } from "@instrument-org/shared/process-holds";
import {
  type StackTaken,
  type ThreadStack,
} from "@instrument-org/shared/thread-stacks";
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
 * How long after main is gone the watchdog ends the host where the host's
 * thread has not: its own check, every second, ends it first wherever it
 * still gets back to its event loop.
 */
const PARENT_GONE_GRACE_MS = 2_000;

/** How many stacks wait for the stall monitor to ask for them. */
const STACKS_KEPT = 8;

/**
 * Starts the host's watchdog (`host-thread-watch.ts`) in a worker thread of
 * its own, `host-watchdog-worker.ts` as `createWatchdogWorker` starts it,
 * which tells main of a held thread on stderr and takes its stack before
 * main's heartbeat kills it, takes a stalled thread's stack for the stall
 * line (`@instrument-org/shared/thread-stacks`), ends the host where main,
 * `parentPid`, is gone and the host's thread has not ended it, and has the
 * time the whole process was held read as `heldMs` from then on. Gives
 * back the beat for the host thread's timer to call, which gives back the
 * count before it, what the counter stood at through any stall the beat
 * ends, and `stackOf` the stack the worker took while it stood there. The
 * worker is unref'd, so it never keeps the host from exiting; one that does
 * not start is logged and leaves the host without a watchdog.
 */
export function startHostWatchdog(
  createWatchdogWorker: (options: WorkerOptions) => Worker,
  parentPid: number,
): {
  beat: () => number;
  stackOf: (beats: number) => ThreadStack | undefined;
} {
  const beats = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);
  const counts = new Int32Array(beats);
  const beatAtBuffer = new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT);
  const beatAt = new BigInt64Array(beatAtBuffer);
  Atomics.store(beatAt, 0, process.hrtime.bigint());
  const held = new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT);
  const heldMs = new BigInt64Array(held);
  measureHoldsWith(() => Number(Atomics.load(heldMs, 0)));
  const stacks = new Map<number, ThreadStack>();
  let noStacks: ThreadStack | undefined;
  try {
    const worker = createWatchdogWorker({
      name: "host-watchdog",
      workerData: {
        beatAt: beatAtBuffer,
        beats,
        checkEveryMs: CHECK_EVERY_MS,
        fd: process.stderr.fd,
        held,
        noteAfterMs: NOTE_AFTER_MS,
        notePrefix: HOST_WATCHDOG_NOTE,
        parentGoneGraceMs: PARENT_GONE_GRACE_MS,
        parentPid,
        stackAfterMs: STACK_AFTER_MS,
      } satisfies HostWatchdogData,
    });
    worker.unref();
    worker.on("message", ({ stack }: StackTaken) => {
      if ("failed" in stack) {
        noStacks = stack;
        console.warn(`Could not take the host thread's stack: ${stack.failed}`);
        return;
      }
      if (stacks.size >= STACKS_KEPT) {
        stacks.clear();
      }
      stacks.set(stack.beats, stack);
    });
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
      Atomics.store(beatAt, 0, process.hrtime.bigint());
      Atomics.store(counts, 1, inspectorUrl() === undefined ? 0 : 1);
      return Atomics.add(counts, 0, 1);
    },
    stackOf: (count) => {
      const stack = stacks.get(count);
      stacks.delete(count);
      return stack ?? noStacks;
    },
  };
}
