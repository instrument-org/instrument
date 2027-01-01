import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import { ToolRefusal } from "../mac-apps/tool";
import { type StayAwake } from "./backend";
import { keepWindowsAwake } from "./windows-calls";

/** The argument that has the server's program keep the computer awake rather than serve. */
export const STAY_AWAKE_ARG = "--stay-awake";

/** How often the process keeping the computer awake looks at whether it still should. */
const LOOK_MS = 1000;
/** How long that process has to say it has started. */
const START_MS = 5000;

const StateSchema = z.object({
  id: z.string(),
  pid: z.number(),
  until: z.iso.datetime(),
});

/** The variable that names the file the process keeping the computer awake is found by. */
export const STAY_AWAKE_FILE_ENV = "INSTRUMENT_STAY_AWAKE_FILE";

/**
 * That file, from what started the server: a chat's calls and the app's own
 * start it with different temp folders, so neither can be left to pick it.
 */
export function stayAwakeFile(): string {
  const file = process.env[STAY_AWAKE_FILE_ENV];
  if (!file) {
    throw new Error(`${STAY_AWAKE_FILE_ENV} is not set.`);
  }
  return file;
}

function readState(file: string): undefined | z.output<typeof StateSchema> {
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- one short line in the temp folder
    return StateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a state that can't be read is one nothing vouches for, and only a new ask writes it
  } catch {
    return undefined;
  }
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Running as someone else, which a signal can't reach.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/**
 * Keeping this computer awake from a process of its own, since the server
 * that is asked ends with the call. `program` is what starts that process:
 * the server's own program, by `STAY_AWAKE_ARG`.
 */
export function stayAwakeBy(
  program: { args: string[]; command: string },
  { file }: { file: string },
): StayAwake {
  const until = () => {
    const state = readState(file);
    return state !== undefined &&
      Date.parse(state.until) > Date.now() &&
      isRunning(state.pid)
      ? new Date(state.until)
      : undefined;
  };
  return {
    start: async (time) => {
      const id = randomUUID();
      const holder = spawn(
        program.command,
        [
          ...program.args,
          STAY_AWAKE_ARG,
          file,
          id,
          time.toISOString(),
          // The app's process, which started this one: gone, the app has quit.
          String(process.ppid),
        ],
        { detached: true, stdio: "ignore", windowsHide: true },
      );
      let failed = false;
      holder.on("error", () => {
        failed = true;
      });
      holder.on("exit", () => {
        failed = true;
      });
      holder.unref();
      const deadline = Date.now() + START_MS;
      while (readState(file)?.id !== id) {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by the process's events
        if (failed || Date.now() > deadline) {
          throw new ToolRefusal("The computer could not be kept awake.");
        }
        await sleep(50);
      }
    },
    stop: async () => {
      // The process keeping it awake ends when its own line is gone.
      rmSync(file, { force: true });
    },
    until: async () => until(),
  };
}

/**
 * Keeps the computer awake, in the process started for it, until the time
 * comes, the app is gone, or another ask or a stop has replaced this one.
 * `hold` starts it and answers what ends it.
 */
export async function keepAwakeUntil({
  appPid,
  file,
  hold = holdAwake,
  id,
  isAppRunning = isRunning,
  until,
}: {
  appPid: number;
  file: string;
  hold?: () => () => void;
  id: string;
  isAppRunning?: (pid: number) => boolean;
  until: Date;
}): Promise<void> {
  const release = hold();
  try {
    writeFileSync(
      file,
      JSON.stringify({ id, pid: process.pid, until: until.toISOString() }),
    );
    while (
      Date.now() < until.getTime() &&
      isAppRunning(appPid) &&
      readState(file)?.id === id
    ) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(LOOK_MS, until.getTime() - Date.now())),
      );
    }
  } finally {
    release();
    if (readState(file)?.id === id) {
      rmSync(file, { force: true });
    }
  }
}

/** `keepAwakeUntil` from the arguments `stayAwakeBy` starts it with. */
export async function keepAwakeFromArgs(args: string[]): Promise<void> {
  const [file, id, until, appPid] = z
    .tuple([z.string(), z.string(), z.iso.datetime(), z.coerce.number().int()])
    .parse(args);
  await keepAwakeUntil({ appPid, file, id, until: new Date(until) });
}

/** Keeps the computer and its screen awake while this process runs, until what it answers is called. */
function holdAwake(): () => void {
  if (process.platform === "win32") {
    return keepWindowsAwake();
  }
  // `-w` has it end with this process, however that ends.
  const caffeinate = spawn(
    "/usr/bin/caffeinate",
    ["-d", "-i", "-w", String(process.pid)],
    { stdio: "ignore" },
  );
  return () => {
    caffeinate.kill();
  };
}
