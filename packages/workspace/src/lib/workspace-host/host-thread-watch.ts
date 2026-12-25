import {
  askThreadForStack,
  shortenFrames,
} from "@instrument-org/shared/thread-stacks";
import fs from "node:fs";

import type { HostWatchdogNote } from "./protocol";
import { watchParent } from "./watch-parent.ts";

/**
 * The host's watchdog, which runs in a worker thread of the host process
 * (`host-watchdog.ts` starts it): it notices when the host's own thread
 * stops getting back to its event loop, and tells main what it can while
 * the thread is held, when nothing on the host's ports answers.
 *
 * The host's thread adds one to a shared counter from its stall monitor's
 * timer (`watchHostStalls`), and writes beside it whether its inspector is
 * open. The worker looks every `checkEveryMs`. A counter that stood still
 * for `noteAfterMs` is noted to main, and again when the inspector opens or
 * closes meanwhile, so main's heartbeat kills no host a debugger may be
 * holding at a breakpoint. Once it stood still for `stackAfterMs`, before
 * main's heartbeat would kill the host, the worker asks the thread for its
 * stack and notes it, which main logs and puts in the report of the kill.
 *
 * Main's heartbeat kills the host after six unanswered pings, 30 s
 * (`HOST_UNANSWERED_PINGS_LIMIT`), and every chat's turn ends with it. That
 * is the budget for any synchronous work on the host's thread, and each
 * stretch of it stays well under 30 s.
 *
 * A check that came late was the whole process held (the computer asleep),
 * and that time counts toward no hold of the thread. The worker adds it up
 * for the host to read as `heldMs` (`@instrument-org/shared/process-holds`).
 *
 * Notes go out as lines on stderr (`HOST_WATCHDOG_NOTE`), written from this
 * thread: main reads the host's stderr, and the host's ports are served by
 * the thread that is held.
 *
 * The same worker takes the stack of each shorter stall for the host's stall
 * line (`runStackSampler`, which `host-watchdog-worker.ts` starts beside this).
 *
 * It also ends the host once main is gone and the host's thread has not
 * ended it within `parentGoneGraceMs`. The host's thread watches for that
 * itself (`watchParent` in `host-main.ts`), its exit handlers run, but a
 * thread held in a loop never gets to it, and on Windows nothing else ends
 * the process: Chromium ends a child whose channel to the browser closed
 * from its IO thread on macOS and Linux only. A host left running would
 * still have `workspace.db` and the chats open when the app is opened again.
 *
 * Runs in the worker as plain Node, so it imports nothing but Node, the
 * shared stack sampler, `watch-parent.ts` and the protocol's types.
 */

/** What the host's thread hands the worker. The buffers are shared, the rest copied. */
export type HostWatchdogData = {
  /** One `BigInt64Array` slot the host's thread keeps `process.hrtime.bigint()` of its last beat in. */
  beatAt: SharedArrayBuffer;
  /**
   * Two `Int32Array` slots: the count the host's thread adds one to from its
   * timer, then 1 while its inspector is open and 0 while not.
   */
  beats: SharedArrayBuffer;
  /** How often the worker looks at the counter. */
  checkEveryMs: number;
  /** Where the notes are written: the host's stderr. */
  fd: number;
  /** One `BigInt64Array` slot the worker keeps the process's total held milliseconds in. */
  held: SharedArrayBuffer;
  /** How long the thread is held before it is noted. */
  noteAfterMs: number;
  /** What opens each note's line (`HOST_WATCHDOG_NOTE`). */
  notePrefix: string;
  /** How long after main is gone the worker ends the host, where the host's thread has not. */
  parentGoneGraceMs: number;
  /** The main process, whose end the worker watches for (`watchParent`). */
  parentPid: number;
  /** How long the thread is held before its stack is taken. */
  stackAfterMs: number;
};

/** What one check found to do. */
export type HostWatchFound = {
  /** A note to write now. */
  note?: HostWatchdogNote;
  /** Ask the thread for its stack, and write it in a note with these. */
  stack?: Omit<HostWatchdogNote, "stack">;
};

/**
 * The watchdog's decisions, apart from its timer and clock, so they can be
 * driven with made-up times. `at` is a monotonic clock in milliseconds,
 * `beats` the thread's counter, `inspecting` whether its inspector was
 * open when it last beat, all read at one check.
 */
export function createHostWatch({
  checkEveryMs,
  noteAfterMs,
  stackAfterMs,
}: Pick<HostWatchdogData, "checkEveryMs" | "noteAfterMs" | "stackAfterMs">) {
  /** A check this long after the one before means this worker was held too. */
  const heldAfterMs = 2 * checkEveryMs;
  let last: { at: number; beats: number; moved: boolean } | undefined;
  let heldMs = 0;
  /** How long the thread has stood still, from checks on time and late checks it had already missed. */
  let stuckMs = 0;
  /** Whether the inspector was open in the last note of this hold, where one was written. */
  let noted: boolean | undefined;
  let askedForStack = false;
  return {
    /** Total time between checks that came late, the whole process held. */
    heldMs: () => heldMs,
    check({
      at,
      beats,
      inspecting,
    }: {
      at: number;
      beats: number;
      inspecting: boolean;
    }): HostWatchFound {
      const previous = last;
      const moved = !previous || beats !== previous.beats;
      last = { at, beats, moved };
      const gap = previous ? at - previous.at : 0;
      const late = gap > heldAfterMs;
      // The thread missed the check before too, so it was stuck before the
      // process was held: the time counts toward the thread's hold.
      const starved = late && !moved && !previous.moved;
      if (late && !starved) {
        heldMs += gap;
      }
      if (moved) {
        stuckMs = 0;
        noted = undefined;
        askedForStack = false;
        return {};
      }
      if (late && !starved) {
        return {};
      }
      stuckMs += gap;
      const found: HostWatchFound = {};
      const held = { heldMs: Math.round(stuckMs), inspecting };
      if (stuckMs >= noteAfterMs && noted !== inspecting) {
        noted = inspecting;
        found.note = held;
      }
      if (stuckMs >= stackAfterMs && !inspecting && !askedForStack) {
        askedForStack = true;
        found.stack = held;
      }
      return found;
    },
  };
}

type Inspector = typeof import("node:inspector");

/**
 * The worker's loop: checks the host thread's counter and main's pid every
 * `checkEveryMs`, keeps the held total, and writes each note on its own
 * line to `fd`. Runs until the process ends.
 */
export function runHostWatchdog(data: HostWatchdogData): void {
  const beats = new Int32Array(data.beats);
  const held = new BigInt64Array(data.held);
  const watch = createHostWatch(data);
  const write = (note: HostWatchdogNote) => {
    try {
      fs.writeSync(data.fd, `${data.notePrefix}${JSON.stringify(note)}\n`);
    } catch {
      // Nowhere to say so: the host's thread is held.
    }
  };
  watchParent({
    exit: () => {
      setTimeout(() => {
        process.kill(process.pid, "SIGKILL");
      }, data.parentGoneGraceMs);
    },
    intervalMs: data.checkEveryMs,
    parentPid: data.parentPid,
  });
  let inspector: Inspector | undefined;
  let noInspector = "";
  try {
    inspector = process.getBuiltinModule("node:inspector");
  } catch (error) {
    noInspector = error instanceof Error ? error.message : String(error);
  }
  setInterval(() => {
    const found = watch.check({
      at: performance.now(),
      beats: Atomics.load(beats, 0),
      inspecting: Atomics.load(beats, 1) === 1,
    });
    Atomics.store(held, 0, BigInt(Math.round(watch.heldMs())));
    if (found.note) {
      write(found.note);
    }
    const { stack } = found;
    if (!stack) {
      return;
    }
    if (!inspector) {
      write({ ...stack, stack: { failed: noInspector } });
      return;
    }
    askThreadForStack(inspector, (taken) => {
      write({
        ...stack,
        stack:
          "failed" in taken
            ? taken
            : {
                frames: shortenFrames(taken.frames),
                waitedMs: Math.round(taken.waitedMs),
              },
      });
    });
  }, data.checkEveryMs);
}
