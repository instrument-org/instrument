import { alarms } from "@instrument-org/shared/alarms";
import { measureHoldsWith } from "@instrument-org/shared/process-holds";
import {
  type StackTaken,
  type ThreadStack,
} from "@instrument-org/shared/thread-stacks";
import { app } from "electron";
import path from "node:path";

import createFreezeWorker from "./freeze-watchdog-worker?nodeWorker";
import { diagnosticsDirOf } from "./diagnostics-dir";
import { createScopedLogger, getLogFileForWorkers } from "./electron-logger";
import {
  describeFreeze,
  FREEZE_MARKER_FILE,
  type FreezeRecovered,
  type FreezeWatchdogData,
} from "./main-thread-freezes";
import { createStallTally, type StallTally } from "./main-thread-stalls";

const log = createScopedLogger("mainThread");

/** How many stacks wait for the stall monitor to ask for them. */
const STACKS_KEPT = 8;

/** Every freeze main came back from since launch. */
const freezes = createStallTally();

/** The freezes main came back from since launch: how many, how long in all, and the longest. */
export function freezesSinceLaunch(): StallTally {
  return freezes.read();
}

/**
 * Starts the worker that notices a frozen main thread (`main-thread-freezes.ts`)
 * and takes a stalled one's stack (`@instrument-org/shared/thread-stacks`), and gives back
 * the heartbeat it watches, for a timer on the main thread to call. The
 * worker is unref'd, so it never keeps the app from exiting.
 *
 * `beat` gives back the count before it, which is what the counter stood at
 * through any stall the beat ends, and `stackOf` the stack the worker took
 * while it stood there.
 *
 * A freeze that ends is logged once more from here, through the alarms gate,
 * with how long it lasted; its start was logged by the worker. The time the
 * worker finds the whole process held is what `heldMs` reads from then on.
 */
export function startFreezeWatchdog(): {
  beat: () => number;
  stackOf: (beats: number) => ThreadStack | undefined;
} {
  const buffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const beats = new Int32Array(buffer);
  const beatAtBuffer = new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT);
  const beatAt = new BigInt64Array(beatAtBuffer);
  Atomics.store(beatAt, 0, process.hrtime.bigint());
  const heldBuffer = new SharedArrayBuffer(BigInt64Array.BYTES_PER_ELEMENT);
  const held = new BigInt64Array(heldBuffer);
  measureHoldsWith(() => Number(Atomics.load(held, 0)));
  const stacks = new Map<number, ThreadStack>();
  let noStacks: ThreadStack | undefined;
  try {
    const worker = createFreezeWorker({
      name: "freeze-watchdog",
      workerData: {
        beatAt: beatAtBuffer,
        beats: buffer,
        held: heldBuffer,
        logFile: getLogFileForWorkers(),
        markerPath: path.join(diagnosticsDirOf(app), FREEZE_MARKER_FILE),
        pid: process.pid,
        version: app.getVersion(),
      } satisfies FreezeWatchdogData,
    });
    worker.unref();
    worker.on("message", (message: FreezeRecovered | StackTaken) => {
      if ("stack" in message) {
        if ("failed" in message.stack) {
          noStacks = message.stack;
          log.warn(
            `Could not take the main thread's stack: ${message.stack.failed}`,
          );
          return;
        }
        if (stacks.size >= STACKS_KEPT) {
          stacks.clear();
        }
        stacks.set(message.stack.beats, message.stack);
        return;
      }
      freezes.add(message.recovered.frozenMs);
      alarms.raise(
        "main-thread-freeze",
        () =>
          `Main thread came back from a freeze of ${describeFreeze(message.recovered)}`,
        (line) => {
          log.warn(line);
        },
      );
    });
    worker.on("error", (error) => {
      log.warn(new Error("The freeze watchdog stopped", { cause: error }));
    });
  } catch (error) {
    log.warn(
      new Error("Could not start the freeze watchdog", { cause: error }),
    );
  }
  return {
    beat: () => {
      Atomics.store(beatAt, 0, process.hrtime.bigint());
      return Atomics.add(beats, 0, 1);
    },
    stackOf: (count) => {
      const stack = stacks.get(count);
      stacks.delete(count);
      return stack ?? noStacks;
    },
  };
}

/**
 * TEST SEAM: keeps the main thread busy for a minute each time the process
 * gets SIGUSR2 (`kill -USR2 <pid>`, macOS and Linux), a freeze to check the
 * watchdog with in a build. Only a development run or a preview build
 * listens.
 */
export function freezeMainOnSignal() {
  process.on("SIGUSR2", () => {
    log.warn("Freezing the main thread for 60 s on SIGUSR2");
    const until = performance.now() + 60_000;
    while (performance.now() < until) {
      // Spin without yielding, as a loop that never ends would.
    }
  });
}
