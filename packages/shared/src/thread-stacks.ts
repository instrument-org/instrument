/**
 * The JavaScript stack of a stalled thread, taken by a watchdog worker in
 * the same process: main's freeze watchdog (Studio's `freeze-watchdog.ts`)
 * and the workspace host's watchdog (`host-watchdog.ts`). The watched thread
 * writes down when it last beat beside its counter, and the worker, once the
 * thread is late enough for its stall monitor to log it, asks the thread's
 * own inspector for one stack: `new Error().stack`, evaluated on the thread
 * through a session the worker connects for that one question. Electron runs
 * no JavaScript for an inspector message that interrupts a running loop, so
 * the worker pauses the thread as a debugger would, which V8 does at its next
 * interrupt check, and the thread answers from the pause: the stack is the
 * code that was running.
 *
 * The pause lasts until the worker hears of it, a few milliseconds.
 * Nothing is profiled or left enabled, and no debugger port opens: the
 * session exists from the question to its answer. One stack is asked for per
 * stall, and none while the thread keeps time.
 *
 * A thread inside a native call (a synchronous file read), in garbage
 * collection, or not running at all answers only once it is back in
 * JavaScript, so the answer says how long it waited, and its frames are
 * where JavaScript carried on rather than what blocked. A thread that came
 * back with no JavaScript running answers with no frames.
 *
 * Everything here runs in the worker as well as on the watched thread, so it
 * imports nothing but Node.
 */

/** How often a stall monitor's timer runs on the thread it watches. */
export const TICK_MS = 100;

/** A tick this late or later is a stall. */
export const STALL_MS = 250;

/** How long after a beat the thread is late enough to be asked for its stack. */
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

/** The thread's answer to one question: its frames, innermost first, and how long it took, or why there are none. */
export type StackAnswer =
  | { failed: string }
  | { frames: string[]; waitedMs: number };

/**
 * What the worker learned about one stall, named by the thread's counter
 * while it stood still.
 */
export type ThreadStack = StackAnswer & { beats: number };

/** The message the worker sends the watched thread for each stack it takes. */
export type StackTaken = { stack: ThreadStack };

/**
 * When the worker looks at the thread's beat and whether to ask for a stack,
 * apart from its timer and its clock. `at` and `beatAt` are one monotonic
 * clock in milliseconds, `beats` the thread's counter.
 */
export function createStackWatch() {
  /** The thread's counter when a stack was last asked for, so a stall is asked about once. */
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

/** `frames` with the middle of a deep stack left out, marked `…`. */
export function shortenFrames(frames: string[]): string[] {
  return frames.length > INNER_FRAMES + OUTER_FRAMES
    ? [...frames.slice(0, INNER_FRAMES), "…", ...frames.slice(-OUTER_FRAMES)]
    : frames;
}

/**
 * A stack in words, for the log: `stack: a (index.js:1:2) < b (index.js:3:4)`,
 * innermost first, with `after <N>ms out of reach` when the thread was not in
 * JavaScript when asked.
 */
export function describeStack(stack: ThreadStack | undefined) {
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
  return `stack${waited}: ${shortenFrames(stack.frames).join(" < ")}`;
}

/** The frame the question itself adds on top of the stack it asks for. */
const QUESTION_FRAME = "<anonymous>:1:1";

type Inspector = typeof import("node:inspector");

/**
 * Asks the process's main thread for its stack once, from a worker. `done`
 * gets the answer whenever the thread gives it, which for a thread stuck
 * outside JavaScript is when it comes back. The question does not keep the
 * worker running; a timer of the worker's has to.
 *
 * `Runtime.evaluate` waits for the thread's event loop or a pause, where the
 * `Debugger` methods are taken in the middle of a loop
 * (`CanDispatchFromV8Interrupt`, Electron's patch to Node's
 * `main_thread_interface.cc`). A thread that answers without the pause is
 * never paused, and one already at a debugger's breakpoint answers there and
 * is left at it.
 */
export function askThreadForStack(
  inspector: Inspector,
  done: (answer: StackAnswer) => void,
) {
  const asked = performance.now();
  let answered = false;
  /** When the thread took its first message, before the time enabling the debugger takes it. */
  let reachedMs: number | undefined;
  try {
    const session = new inspector.Session();
    session.connectToMainThread();
    // Resumed on the pause rather than on the answer: the pause can land in
    // code the thread runs while answering (its queued promise callbacks), and
    // the answer then waits for the resume. Where the pause came first, the
    // question is ahead of the resume in the thread's queue. After the answer,
    // disconnecting is what ends a pause.
    session.on("Debugger.paused", () => {
      if (!answered) {
        session.post("Debugger.resume");
      }
    });
    session.post(
      "Runtime.evaluate",
      { expression: "new Error().stack", returnByValue: true, silent: true },
      (error, reply) => {
        answered = true;
        const waitedMs = reachedMs ?? performance.now() - asked;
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
    // Does nothing but reply.
    session.post("Debugger.disable", () => {
      if (!answered) {
        reachedMs = performance.now() - asked;
      }
    });
    session.post("Debugger.enable", () => {
      if (!answered) {
        session.post("Debugger.pause");
      }
    });
  } catch (error) {
    done({ failed: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * The worker's loop: sleeps until the thread would be late, and asks for its
 * stack once when it is. `beatAt` is one `BigInt64Array` slot the thread
 * keeps `process.hrtime.bigint()` of its last beat in, and `beats` starts
 * with the `Int32Array` slot it adds one to on each. While the thread keeps
 * time that is a look at the shared clock about three times a second. After
 * a stack could not be taken it stops for the rest of the launch. Gives back
 * what is known about the stall the thread is in now, for a freeze line.
 */
export function runStackSampler(
  data: { beatAt: SharedArrayBuffer; beats: SharedArrayBuffer },
  post: (message: StackTaken) => void,
): { describe: () => string } {
  const beats = new Int32Array(data.beats);
  const beatAt = new BigInt64Array(data.beatAt);
  const watch = createStackWatch();
  let asking: number | undefined;
  let latest: ThreadStack | undefined;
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
      askThreadForStack(inspector, (answer) => {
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
