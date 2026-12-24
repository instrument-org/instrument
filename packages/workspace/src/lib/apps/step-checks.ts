import path from "node:path";

import {
  type AppStep,
  type AppWay,
  type StepCheck,
  type StepPlatform,
} from "./catalog";
import { type AppConnectionStatus } from "./connection-status";

/**
 * What a way's checks are answered from on this computer. Each is handed in,
 * so the checks say nothing of where an answer comes from: the installed
 * apps are the main process's to list, and a command runs in the agent's
 * sandboxed shell.
 */
export type StepProbes = {
  /** Whether anything answers at the address, which is on this computer. */
  answers: (address: string) => Promise<boolean>;
  /** Whether the command is found on the agent shell's PATH. */
  commandFound: (name: string) => Promise<boolean>;
  /** Where the app set up on this way stands, when one is. */
  connection?: AppConnectionStatus | undefined;
  /** Whether the path, absolute and under the home folder, is there and this app can read it. */
  fileReadable: (absolutePath: string) => Promise<boolean>;
  homeDir: string;
  /** The bundle ids of the apps installed here, on macOS; undefined where this build cannot list them. */
  installedApps: ReadonlySet<string> | undefined;
  platform: StepPlatform;
  /** Runs a command in the agent's sandboxed shell. */
  run: (command: string) => Promise<{ exitCode: number; output: string }>;
  /** The steps with no check that the person has acted on, by their place among the way's steps. */
  taken?: ReadonlySet<number>;
};

/** A step with where it stands: done, the one to do next, or one that waits on it. */
export type StepState = {
  /** The step's place among the way's steps as the directory writes them. */
  index: number;
  state: "done" | "later" | "next";
  step: AppStep;
};

/** The platform names the directory writes, by Node's. */
export function stepPlatform(platform: NodeJS.Platform): StepPlatform {
  return platform === "darwin"
    ? "mac"
    : platform === "win32"
      ? "windows"
      : "linux";
}

/**
 * Where each of a way's steps stands on this computer, in order, leaving out
 * the steps for other platforms. Every check is run, so a step done out of
 * order shows as done; the first one that is not is `next`, and the rest
 * wait on it. A step with no check is done once the person has acted on it
 * (`taken`).
 */
export async function stepStates(
  way: Pick<AppWay, "steps">,
  probes: StepProbes,
): Promise<StepState[]> {
  const here = way.steps.flatMap((step, index) =>
    step.on === undefined || step.on.includes(probes.platform)
      ? [{ index, step }]
      : [],
  );
  const done = await Promise.all(
    here.map(async ({ index, step }) =>
      step.check === undefined
        ? (probes.taken?.has(index) ?? false)
        : checkPasses(step.check, probes),
    ),
  );
  const next = done.indexOf(false);
  return here.map(({ index, step }, place) => ({
    index,
    state: done[place] === true ? "done" : place === next ? "next" : "later",
    step,
  }));
}

/**
 * The places of a way's steps with no check that the person took, from the
 * texts kept with the app's connection (`AppConnection.stepsTaken`).
 */
export function stepsTakenAmong(
  way: Pick<AppWay, "steps">,
  texts: readonly string[] | undefined,
): ReadonlySet<number> {
  return new Set(
    way.steps.flatMap((step, index) =>
      step.check === undefined && (texts?.includes(step.text) ?? false)
        ? [index]
        : [],
    ),
  );
}

/** Whether only the person's word says a step is done, with nothing to check it by. */
export function isTakenOnTrust(step: AppStep): boolean {
  return step.check === undefined;
}

/** Whether a check passes here. One that cannot be answered, or that fails to run, does not. */
async function checkPasses(
  check: StepCheck,
  probes: StepProbes,
): Promise<boolean> {
  try {
    if ("app" in check) {
      return probes.installedApps?.has(check.app) ?? false;
    }
    if ("command" in check) {
      return await probes.commandFound(check.command);
    }
    if ("run" in check) {
      const { exitCode, output } = await probes.run(check.run);
      return (
        exitCode === 0 &&
        (check.has === undefined || output.includes(check.has)) &&
        (check.lacks === undefined || !output.includes(check.lacks))
      );
    }
    if ("file" in check) {
      const absolute = homePath(check.file, probes.homeDir);
      return absolute !== undefined && (await probes.fileReadable(absolute));
    }
    if ("answers" in check) {
      return await probes.answers(check.answers);
    }
    return probes.connection === check.connection;
  } catch {
    return false;
  }
}

/**
 * A path the directory writes, as the absolute path under the home folder it
 * names, or undefined for one that leads anywhere else: the directory is
 * served, and says nothing of the rest of the disk.
 */
function homePath(written: string, homeDir: string): string | undefined {
  const absolute = path.resolve(homeDir, written.replace(/^~[/\\]/, ""));
  const within = path.relative(homeDir, absolute);
  return within === "" || within.startsWith("..") || path.isAbsolute(within)
    ? undefined
    : absolute;
}
