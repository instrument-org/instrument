import { spawn } from "node:child_process";
import { z } from "zod";

import { ToolRefusal } from "../mac-apps/tool";
import { type ComputerBackend, type DisplaysChange } from "./backend";
import { KEEP_DISPLAYS_SECONDS } from "./displays";
import { isRunning } from "./stay-awake";
import {
  askToKeepDisplays,
  type DisplaysTrial,
  windowsDisplaysTrial,
} from "./windows-calls";

/** The argument that has the server's program hold a change to the displays rather than serve. */
export const TRY_DISPLAYS_ARG = "--try-displays";
/** The argument that has it ask the person whether to keep one. */
export const ASK_TO_KEEP_ARG = "--ask-to-keep-displays";

/** What the process holding a change exits with once it is kept, and once it has gone back. */
const KEPT = 0;
const WENT_BACK = 3;

/** How often it looks at whether the app and the server still run. */
const LOOK_MS = 250;
/** How long past the person's time it may take before it counts as stuck. */
const STUCK_MS = 15_000;

interface Program {
  args: string[];
  command: string;
}

const ChangeSchema = z.union([
  z.object({ arrangement: z.enum(["extend", "mirror"]) }),
  z.object({
    mode: z.object({
      height: z.number(),
      hz: z.number(),
      pixelWidth: z.number(),
      width: z.number(),
    }),
  }),
]);

/**
 * Changing Windows' displays from a process of its own, which takes the
 * change back unless the person keeps it: `program` is what starts it, the
 * server's own program, by `TRY_DISPLAYS_ARG`. It watches the app and this
 * process, and this one watches it, so whichever is left takes the change
 * back.
 */
export function tryDisplaysBy(
  program: Program,
  {
    appPid,
    trial,
  }: { appPid: number; trial: (change: DisplaysChange) => DisplaysTrial },
): NonNullable<ComputerBackend["tryDisplays"]> {
  return async (change, signal) => {
    signal?.throwIfAborted();
    const { goBack } = trial(change);
    const holder = spawn(
      program.command,
      [
        ...program.args,
        TRY_DISPLAYS_ARG,
        JSON.stringify(change),
        String(process.pid),
        String(appPid),
      ],
      // Detached, so that it outlives an app that ends.
      { detached: true, stdio: ["ignore", "ignore", "pipe"] },
    );
    let why = "";
    holder.stderr.setEncoding("utf8").on("data", (text: string) => {
      why += text;
    });
    const stop = () => {
      holder.kill();
    };
    const stuck = setTimeout(stop, KEEP_DISPLAYS_SECONDS * 1000 + STUCK_MS);
    signal?.addEventListener("abort", stop);
    const code = await new Promise<null | number>((resolve) => {
      holder.on("error", () => {
        resolve(null);
      });
      holder.on("close", resolve);
    });
    clearTimeout(stuck);
    signal?.removeEventListener("abort", stop);
    if (code === KEPT || code === WENT_BACK) {
      return code === KEPT;
    }
    goBack();
    signal?.throwIfAborted();
    throw new ToolRefusal(
      why.trim() || "The displays could not be changed, and are as they were.",
    );
  };
}

/**
 * Changes the displays and saves that only if `ask` answers yes in time with
 * the processes of `pids` still running; else, and on any failure, they go
 * back. Answers whether it was kept. `ask` is stopped by its signal.
 */
export async function holdDisplays({
  ask,
  isAlive = isRunning,
  pids,
  seconds = KEEP_DISPLAYS_SECONDS,
  trial: { goBack, keep, start },
}: {
  ask: (signal: AbortSignal) => Promise<boolean>;
  isAlive?: (pid: number) => boolean;
  pids: number[];
  seconds?: number;
  trial: DisplaysTrial;
}): Promise<boolean> {
  const over = new AbortController();
  let look: NodeJS.Timeout | undefined;
  let isKept = false;
  try {
    start();
    const until = Date.now() + seconds * 1000;
    const isWanted = () => Date.now() < until && pids.every(isAlive);
    const lapsed = new Promise<false>((resolve) => {
      look = setInterval(() => {
        if (!isWanted()) {
          resolve(false);
        }
      }, LOOK_MS);
    });
    if ((await Promise.race([ask(over.signal), lapsed])) && isWanted()) {
      keep();
      isKept = true;
    }
    return isKept;
  } finally {
    clearInterval(look);
    over.abort();
    if (!isKept) {
      goBack();
    }
  }
}

/**
 * `holdDisplays` from the arguments `tryDisplaysBy` starts it with, answering
 * the code to exit with, its failure in words on stderr.
 */
export async function tryDisplaysFromArgs(
  args: string[],
  program: Program,
): Promise<number> {
  const [change, ...pids] = z
    .tuple([z.string(), z.coerce.number().int(), z.coerce.number().int()])
    .parse(args);
  try {
    const isKept = await holdDisplays({
      ask: (signal) => askBy(program, signal),
      pids,
      trial: windowsDisplaysTrial(ChangeSchema.parse(JSON.parse(change))),
    });
    return isKept ? KEPT : WENT_BACK;
  } catch (error) {
    process.stderr.write(error instanceof Error ? error.message : "");
    return 1;
  }
}

/** Asks from a process of its own, since Windows' dialog holds the process it is in and closes with it. */
function askBy(program: Program, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    // No `windowsHide`, which would hide the dialog too.
    const dialog = spawn(
      program.command,
      [...program.args, ASK_TO_KEEP_ARG, String(KEEP_DISPLAYS_SECONDS)],
      { signal, stdio: "ignore" },
    );
    dialog.on("error", () => {
      resolve(false);
    });
    dialog.on("close", (code) => {
      resolve(code === KEPT);
    });
  });
}

/** Asks the person, from the arguments `askBy` starts it with, answering the code to exit with. */
export function askFromArgs(args: string[]): number {
  const [seconds] = z.tuple([z.coerce.number().int()]).parse(args);
  return askToKeepDisplays(seconds) ? KEPT : WENT_BACK;
}
