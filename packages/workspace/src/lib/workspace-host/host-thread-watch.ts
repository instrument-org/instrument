import fs from "node:fs";

import type { HostThreadStack, HostWatchdogNote } from "./protocol";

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
 * Runs in the worker as plain Node, so it imports nothing but Node and the
 * protocol's types.
 */

/** What the host's thread hands the worker. The buffers are shared, the rest copied. */
export type HostWatchdogData = {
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

// oxlint-disable-next-line studio/no-word-matching -- V8's stack text, which `Runtime.evaluate` hands back with no structured form
const FRAME = /^\s*at (?:async )?(?:(.+?) \()?(.+?)(?::(\d+):(\d+))?\)?$/;

/**
 * The frames of a V8 stack, innermost first, each as `name (file:line:column)`
 * with the file's folders left out: a path names the person's home folder,
 * and the bundle's file names are enough to resolve a frame.
 */
export function framesOfStack(stack: string): string[] {
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    const match = FRAME.exec(line);
    if (!match) {
      continue;
    }
    const [, name, place = "", row, column] = match;
    const where =
      row && column ? `${fileOf(place)}:${row}:${column}` : fileOf(place);
    frames.push(name ? `${name} (${where})` : where);
  }
  return frames;
}

/** A frame's file without its folders: Node's own by name, a package's from the package down. */
function fileOf(place: string) {
  if (place.startsWith("node:")) {
    return place;
  }
  const slashed = place.replaceAll("\\", "/");
  const packageAt = slashed.lastIndexOf("/node_modules/");
  return packageAt === -1
    ? slashed.slice(slashed.lastIndexOf("/") + 1)
    : slashed.slice(packageAt + "/node_modules/".length);
}

/** The frame the question itself adds on top of the stack it asks for. */
const QUESTION_FRAME = "<anonymous>:1:1";

/**
 * How many frames a note names, the innermost and then the outermost, so a
 * note stays one short line on a pipe main reads line by line.
 */
const INNER_FRAMES = 8;
const OUTER_FRAMES = 3;

/** `frames` with the middle of a deep stack left out, marked `…`. */
function shortened(frames: string[]): string[] {
  return frames.length > INNER_FRAMES + OUTER_FRAMES
    ? [...frames.slice(0, INNER_FRAMES), "…", ...frames.slice(-OUTER_FRAMES)]
    : frames;
}

type Inspector = typeof import("node:inspector");

/**
 * Asks the host's thread for its stack once: `new Error().stack`, evaluated
 * on that thread through an inspector session connected for the one
 * question. V8 answers at its next interrupt check, in the middle of a loop
 * that never yields, so the stack is the code that was running; a thread
 * inside a native call answers only once it is back in JavaScript. Nothing
 * is paused or left enabled, and no debugger port opens.
 */
function askThreadForStack(
  inspector: Inspector,
  done: (stack: HostThreadStack) => void,
) {
  const asked = performance.now();
  try {
    const session = new inspector.Session();
    session.connectToMainThread();
    session.post(
      "Runtime.evaluate",
      { expression: "new Error().stack", returnByValue: true, silent: true },
      (error, reply) => {
        const waitedMs = Math.round(performance.now() - asked);
        session.disconnect();
        // Whatever the expression gave, which a stack formatter the app
        // replaced could make something other than text.
        const stack: unknown = error ? undefined : reply.result.value;
        if (typeof stack !== "string") {
          done({ failed: error ? error.message : "the stack was not text" });
          return;
        }
        const frames = framesOfStack(stack);
        done({
          frames: shortened(
            frames[0] === QUESTION_FRAME ? frames.slice(1) : frames,
          ),
          waitedMs,
        });
      },
    );
  } catch (error) {
    done({ failed: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The worker's loop: checks the host thread's counter every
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
      write({ ...stack, stack: taken });
    });
  }, data.checkEveryMs);
}
