import type { FreezeWatchdogData } from "./main-thread-freezes";

/**
 * The JavaScript stack of a stalled main thread, taken by the freeze
 * watchdog's worker. Main writes down when it last beat beside its counter,
 * and the worker, once main is late enough for the stall monitor to log it,
 * asks main's own inspector for one stack: `new Error().stack`, evaluated on
 * the main thread through a session the worker connects for that one
 * question. V8 answers at its next interrupt check, in the middle of a loop
 * that never yields, so the stack is the code that was running.
 *
 * Nothing is paused, profiled or left enabled, and no debugger port opens:
 * the session exists from the question to its answer. One stack is asked for
 * per stall, and none while main keeps time.
 *
 * A thread inside a native call (a synchronous file read), in garbage
 * collection, or not running at all answers only once it is back in
 * JavaScript, so the answer says how long it waited, and its frames are
 * where JavaScript carried on rather than what blocked. A thread that came
 * back with no JavaScript running answers with no frames.
 *
 * Everything here runs in the worker as well as in main, so it imports
 * nothing but Node.
 */

/** How often the stall monitor's timer runs on the main thread. */
export const TICK_MS = 100;

/** A tick this late or later is a stall. */
export const STALL_MS = 250;

/** How long after a beat main is late enough to be asked for its stack. */
const ASK_AFTER_MS = TICK_MS + STALL_MS;

/**
 * A check this late was the whole process held (the computer asleep), which
 * is no stall and gets no stack.
 */
const HELD_AFTER_MS = 1_000;

/** An answer slower than this came from a thread that was not in JavaScript when asked. */
const OUT_OF_REACH_MS = 50;

/** How many frames a line names: the innermost, then the outermost. */
const INNER_FRAMES = 8;
const OUTER_FRAMES = 3;

/**
 * What the worker learned about one stall, named by main's counter while it
 * stood still: the frames, innermost first, and how long main took to
 * answer, or why no stack could be taken at all.
 */
export type MainStack =
  | { beats: number; failed: string }
  | { beats: number; frames: string[]; waitedMs: number };

/** The message the worker sends main for each stack it takes. */
export type StackTaken = { stack: MainStack };

/**
 * When the worker looks at main's beat and whether to ask for a stack, apart
 * from its timer and its clock. `at` and `beatAt` are one monotonic clock in
 * milliseconds, `beats` main's counter.
 */
export function createStackWatch() {
  /** Main's counter when a stack was last asked for, so a stall is asked about once. */
  let askedBeats: number | undefined;
  /** When this check was meant to run. */
  let due: number | undefined;
  return {
    check({
      at,
      beatAt,
      beats,
    }: {
      at: number;
      beatAt: number;
      beats: number;
    }): { againInMs: number; take: boolean } {
      const held = due !== undefined && at - due >= HELD_AFTER_MS;
      const sinceBeat = at - beatAt;
      if (sinceBeat < ASK_AFTER_MS) {
        const againInMs = ASK_AFTER_MS - sinceBeat;
        due = at + againInMs;
        return { againInMs, take: false };
      }
      const take = beats !== askedBeats && !held;
      askedBeats = beats;
      due = at + ASK_AFTER_MS;
      return { againInMs: ASK_AFTER_MS, take };
    },
  };
}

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

/**
 * A stack in words, for the log: `stack: a (index.js:1:2) < b (index.js:3:4)`,
 * innermost first, with `after <N>ms out of reach` when main was not in
 * JavaScript when asked.
 */
export function describeStack(stack: MainStack | undefined) {
  if (!stack) {
    return "no stack taken";
  }
  if ("failed" in stack) {
    return `no stack (${stack.failed})`;
  }
  const waited =
    stack.waitedMs >= OUT_OF_REACH_MS
      ? ` after ${Math.round(stack.waitedMs)}ms out of reach`
      : "";
  if (stack.frames.length === 0) {
    return `no JavaScript on the stack${waited}`;
  }
  const frames =
    stack.frames.length > INNER_FRAMES + OUTER_FRAMES
      ? [
          ...stack.frames.slice(0, INNER_FRAMES),
          "…",
          ...stack.frames.slice(-OUTER_FRAMES),
        ]
      : stack.frames;
  return `stack${waited}: ${frames.join(" < ")}`;
}

/** The frame the question itself adds on top of the stack it asks for. */
const QUESTION_FRAME = "<anonymous>:1:1";

type Inspector = typeof import("node:inspector");

/**
 * Asks the main thread for its stack once, from the worker. `done` gets the
 * answer whenever main gives it, which for a main thread stuck outside
 * JavaScript is when it comes back.
 */
function askMainForStack(
  inspector: Inspector,
  done: (
    answer: { failed: string } | { frames: string[]; waitedMs: number },
  ) => void,
) {
  const asked = performance.now();
  try {
    const session = new inspector.Session();
    session.connectToMainThread();
    session.post(
      "Runtime.evaluate",
      { expression: "new Error().stack", returnByValue: true, silent: true },
      (error, reply) => {
        const waitedMs = performance.now() - asked;
        session.disconnect();
        // `value` is whatever the expression gave, which a stack formatter
        // the app replaced could make something other than text.
        const stack: unknown = error ? undefined : reply.result.value;
        if (typeof stack !== "string") {
          done({ failed: error ? error.message : "the stack was not text" });
          return;
        }
        const frames = framesOfStack(stack);
        done({
          frames: frames[0] === QUESTION_FRAME ? frames.slice(1) : frames,
          waitedMs,
        });
      },
    );
  } catch (error) {
    done({ failed: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The worker's loop: sleeps until main would be late, and asks for its stack
 * once when it is. While main keeps time that is a look at the shared clock
 * about three times a second. After a stack could not be taken it stops for
 * the rest of the launch. Gives back what is known about the stall main is in
 * now, for the freeze watchdog's own line.
 */
export function runStackSampler(
  data: Pick<FreezeWatchdogData, "beatAt" | "beats">,
  post: (message: StackTaken) => void,
): { describe: () => string } {
  const beats = new Int32Array(data.beats);
  const beatAt = new BigInt64Array(data.beatAt);
  const watch = createStackWatch();
  let asking: number | undefined;
  let latest: MainStack | undefined;
  let inspector: Inspector;
  try {
    inspector = process.getBuiltinModule("node:inspector");
  } catch (error) {
    latest = {
      beats: Atomics.load(beats, 0),
      failed: error instanceof Error ? error.message : String(error),
    };
    post({ stack: latest });
    return { describe: () => describeStack(latest) };
  }

  const check = () => {
    if (latest && "failed" in latest) {
      return;
    }
    const count = Atomics.load(beats, 0);
    const { againInMs, take } = watch.check({
      at: Number(process.hrtime.bigint()) / 1e6,
      beatAt: Number(Atomics.load(beatAt, 0)) / 1e6,
      beats: count,
    });
    if (take && asking === undefined) {
      asking = count;
      askMainForStack(inspector, (answer) => {
        asking = undefined;
        latest = { beats: count, ...answer };
        post({ stack: latest });
      });
    }
    setTimeout(check, againInMs);
  };
  setTimeout(check, ASK_AFTER_MS);

  return {
    describe: () => {
      const count = Atomics.load(beats, 0);
      if (asking === count) {
        return "JavaScript out of reach";
      }
      return describeStack(
        latest && ("failed" in latest || latest.beats === count)
          ? latest
          : undefined,
      );
    },
  };
}
