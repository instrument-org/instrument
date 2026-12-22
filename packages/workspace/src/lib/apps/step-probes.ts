import { execa } from "execa";
import fs from "node:fs/promises";
import os from "node:os";

import { shellPathReady } from "../login-shell-path";
import { inheritedEnv } from "../native-env";
import { programEnv, programSearchPath } from "../program-search-path";
import {
  appNativeReach,
  launchNative,
  wrapNativeCommand,
} from "../native-sandbox";
import { programsOnPath } from "../programs-on-path";
import { type AppWay } from "./catalog";
import { type AppConnectionStatus } from "./connection-status";
import { type StepProbes, stepPlatform } from "./step-checks";

/** How long a step's command may take before its check counts as not passed. */
const RUN_TIMEOUT_MS = 10_000;

/** How long an app on this computer has to answer at its address. */
const ANSWER_TIMEOUT_MS = 2000;

type InstalledApps = (bundleIds: string[]) => Promise<ReadonlySet<string>>;

let installedAppsHere: InstalledApps | undefined;

/**
 * Says how the apps installed on this computer are found, by bundle id. The
 * app registers it at launch, since asking the system is its to do; until
 * then no `app` check passes.
 */
export function registerInstalledApps(find: InstalledApps | undefined): void {
  installedAppsHere = find;
}

/**
 * Which of the bundle ids name an app installed on this computer, or
 * undefined where nothing can say (no finder registered, or it failed).
 */
export async function installedAppsHereAmong(
  bundleIds: string[],
): Promise<ReadonlySet<string> | undefined> {
  return installedAppsHere === undefined || bundleIds.length === 0
    ? undefined
    : installedAppsHere(bundleIds).catch(() => undefined);
}

/**
 * What a way's checks are answered from on this computer: the apps the
 * system says are installed, the PATH the agent's shell finds programs on,
 * and a step's command run as the app's own, sandboxed, so a command the
 * directory names can change nothing on disk.
 */
export async function stepProbesHere(
  way: Pick<AppWay, "steps">,
  { connection }: { connection?: AppConnectionStatus } = {},
): Promise<StepProbes> {
  const bundleIds = way.steps.flatMap((step) =>
    step.check && "app" in step.check ? [step.check.app] : [],
  );
  const installedApps = await installedAppsHereAmong(bundleIds);
  const programNamed = async (name: string) => {
    // A person's own programs are on the login shell's PATH, which the
    // first check after startup waits for.
    await shellPathReady();
    return (await programsOnPath(name, { path: programSearchPath() }))[0];
  };
  return {
    answers: async (address) => {
      // Any answer will do, a refusal included: the check is that the app
      // is serving, and what it serves is the connection test's to judge.
      try {
        await fetch(address, {
          method: "GET",
          signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
        });
        return true;
      } catch {
        return false;
      }
    },
    commandFound: async (name) => (await programNamed(name)) !== undefined,
    connection,
    // Opened, since a file macOS keeps from this app until the person allows
    // it, as another app's own data is, still answers a look at its details.
    fileReadable: async (absolutePath) => {
      try {
        await (await fs.open(absolutePath, "r")).close();
        return true;
      } catch {
        return false;
      }
    },
    homeDir: os.homedir(),
    installedApps,
    platform: stepPlatform(process.platform),
    run: async (command) => {
      // No shell reads the command: its first word is a program on the
      // PATH and the rest are its arguments as written.
      const [name = "", ...args] = command.trim().split(/\s+/);
      const program = await programNamed(name);
      if (program === undefined) {
        return { exitCode: 127, output: "" };
      }
      const spawned = wrapNativeCommand(program, args, appNativeReach());
      const env = inheritedEnv(programEnv(), spawned);
      const launch = launchNative(spawned, { env });
      const result = await execa(launch.file, launch.args, {
        all: true,
        cancelSignal: AbortSignal.timeout(RUN_TIMEOUT_MS),
        env,
        extendEnv: false,
        reject: false,
        stdin: "ignore",
      });
      return { exitCode: result.exitCode ?? 1, output: result.all };
    },
  };
}
