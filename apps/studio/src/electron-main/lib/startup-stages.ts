// What a launch was doing when it died. Electron starts Crashpad in the main
// process only when JavaScript calls `crashReporter.start()`, so `boot.ts`
// calls it first, before the rest of the app loads; a native crash before
// that leaves no dump. The logger writes later than such a crash comes, so
// each stage of the launch is written down here as it begins, synchronously,
// straight to `startup-stages.log` in the diagnostics folder, where the OS
// keeps it even when the process dies a moment later. The last line of a
// launch that never started names what was running. The minidump carries the
// stage too, as its `startup_stage` parameter.
import { testCopy } from "@instrument-org/workspace/test-copy";
import { crashReporter } from "electron";
import fs from "node:fs";
import path from "node:path";

import { diagnosticsDirOf } from "./diagnostics-dir";
import {
  type LaunchContext,
  type PastLaunch,
  PREVIOUS_STARTUP_STAGES_FILE,
  readPastLaunches,
  STARTUP_NOTES,
  STARTUP_STAGES_FILE,
} from "./startup-history";

/** Each stage is noted as it begins. */
export type StartupStage =
  | "start-crash-reporter"
  | "open-recovery-window"
  | "check-keychain"
  | "load-startup-modules"
  | "set-up-environment"
  | "start-logging"
  | "trust-system-certificates"
  | "open-workspace"
  | "register-stored-paths"
  | "resolve-workspace"
  | "settle-platform-api"
  | "settle-machine-folders"
  | "begin-workspace-run"
  | "mark-workspace-open"
  | "finish-environment"
  | "load-remaining-modules"
  | "take-lock"
  | "prepare-before-ready"
  | "register-crash-diagnostics"
  | "wait-for-ready"
  | "show-first-window"
  | "load-rest-of-main";

/** Past this, the file becomes the previous one and a new one starts. */
const MAX_STARTUP_STAGES_BYTES = 64 * 1024;

// Each line names its launch, since a second launch that loses the lock
// writes beside the running one.
const launchId = `${process.pid.toString()}@${new Date(performance.timeOrigin).toISOString()}`;

let file: number | undefined;
/** The folder the log is in, which the recovery window moves its own userData away from. */
let logDir: string | undefined;
let reporterStarted = false;

/**
 * Where the crash reporter keeps its dumps: the folder a
 * `--crash-reporter-directory=<absolute path>` switch names, for a launch a
 * person runs by hand to collect one, otherwise `Crashpad` in the
 * diagnostics folder. A relative path is ignored, since it would resolve
 * against wherever the launch happened to start.
 */
export function crashDumpsDirectory(
  diagnosticsDir: string,
  chosen: string,
): { dir: string; ignored?: string } {
  const own = path.join(diagnosticsDir, "Crashpad");
  if (!chosen) {
    return { dir: own };
  }
  if (!path.isAbsolute(chosen)) {
    return {
      dir: own,
      ignored: `--crash-reporter-directory=${chosen} is not an absolute path`,
    };
  }
  return { dir: path.normalize(chosen) };
}

/**
 * Starts Crashpad and the stage log, once userData is settled and before
 * anything else of the app loads. Never throws: a launch goes on without
 * either, and the log says which failed.
 */
export function startCrashCapture(
  app: Pick<
    Electron.App,
    "commandLine" | "getPath" | "getVersion" | "isPackaged" | "setPath"
  >,
) {
  let diagnosticsDir: string;
  try {
    diagnosticsDir = diagnosticsDirOf(app);
  } catch {
    diagnosticsDir = app.getPath("userData");
  }
  openStartupStages(diagnosticsDir);
  noteStartupLine(`${STARTUP_NOTES.version}${app.getVersion()}`);
  // How an orderly ending is told from a crash, which never reaches it.
  // Nothing is written once the launch has opened the app.
  process.on("exit", (code) => {
    noteStartupLine(`${STARTUP_NOTES.exited}${code.toString()}`);
  });
  const dumps = crashDumpsDirectory(
    diagnosticsDir,
    app.commandLine.getSwitchValue("crash-reporter-directory"),
  );
  if (dumps.ignored) {
    noteStartupLine(dumps.ignored);
  }
  noteStage("start-crash-reporter", `dumps in ${dumps.dir}`);
  // Crashpad makes its database folder itself, but not the folders above it.
  // A folder that can't be made falls back to the one the app keeps.
  let dir = dumps.dir;
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    dir = path.join(diagnosticsDir, "Crashpad");
    noteStartupLine(
      `couldn't make ${dumps.dir} (${errorText(error)}), so dumps go in ${dir}`,
    );
  }
  try {
    app.setPath("crashDumps", dir);
    crashReporter.start({
      // A crash made on purpose puts no "quit unexpectedly" dialog of the
      // Mac's over whatever the person at this computer is doing.
      ...(crashStage() && { ignoreSystemCrashHandler: true }),
      uploadToServer: false,
    });
    reporterStarted = true;
    noteStartupLine("crash reporter started");
  } catch (error) {
    noteStartupLine(`crash reporter failed to start: ${errorText(error)}`);
  }
}

/**
 * The launches before this one, to tell whether the app has been opening. None
 * in a development run, which is stopped and started over partway through all
 * the time, unless `INSTRUMENT_RECOVERY_WINDOW=1` asks for the recovery window
 * there.
 */
export function pastLaunches(
  app: Pick<Electron.App, "getPath" | "getVersion" | "isPackaged">,
): { context: LaunchContext; launches: PastLaunch[] } {
  const watched =
    app.isPackaged || process.env.INSTRUMENT_RECOVERY_WINDOW === "1";
  return {
    context: { launchId, version: app.getVersion() },
    launches: watched ? readPastLaunches(logDir ?? diagnosticsDirOf(app)) : [],
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Notes that a stage of the launch begins. In a test copy,
 * `INSTRUMENT_CRASH_AT_STAGE=<stage>` crashes the process natively right
 * after, to check that a crash there leaves a dump and this line.
 */
export function noteStage(stage: StartupStage, detail?: string) {
  noteStartupLine(detail ? `stage ${stage}: ${detail}` : `stage ${stage}`);
  if (reporterStarted) {
    try {
      crashReporter.addExtraParameter("startup_stage", stage);
    } catch {
      // The dump goes without it.
    }
  }
  if (crashStage() === stage) {
    process.crash();
  }
}

/** Notes how something in the launch turned out. */
export function noteStartupLine(text: string) {
  if (file === undefined) {
    return;
  }
  const line = `${new Date().toISOString()} ${launchId} +${Math.round(performance.now()).toString()}ms ${text}\n`;
  try {
    // oxlint-disable-next-line studio/no-sync-write -- the line has to be on disk before the next stage, which can crash the process
    fs.writeSync(file, line);
  } catch {
    // The launch goes on without its stage log.
  }
}

/**
 * Asks the person something the launch waits on. A launch that ends before the
 * answer, force-quit included, is not one that failed to open.
 */
export async function waitForAnswer<T>(ask: () => Promise<T> | T): Promise<T> {
  noteStartupLine(STARTUP_NOTES.asking);
  try {
    return await ask();
  } finally {
    noteStartupLine("answered");
  }
}

/** Closes the stage log once the launch is through, and takes the stage off later dumps; later notes do nothing. */
export function closeStartupStages() {
  noteStartupLine(STARTUP_NOTES.started);
  // A crash from here on is not a startup crash, so its dump names no stage.
  if (reporterStarted) {
    try {
      crashReporter.removeExtraParameter("startup_stage");
    } catch {
      // The dump keeps the last stage.
    }
  }
  if (file === undefined) {
    return;
  }
  try {
    fs.closeSync(file);
  } catch {
    // Already gone.
  }
  file = undefined;
}

function openStartupStages(dir: string) {
  logDir = dir;
  const current = path.join(dir, STARTUP_STAGES_FILE);
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (
      (fs.statSync(current, { throwIfNoEntry: false })?.size ?? 0) >
      MAX_STARTUP_STAGES_BYTES
    ) {
      fs.renameSync(current, path.join(dir, PREVIOUS_STARTUP_STAGES_FILE));
    }
    // oxlint-disable-next-line studio/no-sync-content-read -- the stage log is in userData on local disk and opened once, before the app loads
    file = fs.openSync(current, "a");
  } catch {
    file = undefined;
  }
}

/** The stage a test copy is asked to crash at, if any. */
function crashStage(): string | undefined {
  try {
    return testCopy()
      ? process.env.INSTRUMENT_CRASH_AT_STAGE || undefined
      : undefined;
  } catch {
    return undefined;
  }
}
