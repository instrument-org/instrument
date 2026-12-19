// How the launches before this one went, read back from the stage log
// (`startup-stages.ts`), and whether this one should open the recovery window
// in place of the app. `boot.ts` asks on every launch before anything else of
// the app loads, so this imports only Node's own modules.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const STARTUP_STAGES_FILE = "startup-stages.log";
export const PREVIOUS_STARTUP_STAGES_FILE = "startup-stages.old.log";

/** The lines of the stage log that say how a launch went. */
export const STARTUP_NOTES = {
  /** The launch put up its windows. */
  started: "started",
  /** The process ended in an orderly way; the exit code follows. */
  exited: "exited with code ",
  /** The launch threw; the message follows. */
  failed: "failed: ",
  /** A second launch that handed over to the one running. */
  handedOver: "lock held elsewhere, so this launch exits",
  /** The recovery window is opening. */
  recovery: "stage open-recovery-window",
  /** The recovery window couldn't come up, so the app opens in its place; why follows. */
  recoveryFailed: "recovery window didn't open: ",
  /** The launch waits for the person to answer a dialog or a system prompt. */
  asking: "waiting for an answer",
  version: "version ",
} as const;

/**
 * The exit codes of a launch that ended on purpose: a quit, a relaunch for
 * the keychain, an update, and a development build's restart
 * (`DEV_RELAUNCH_EXIT_CODE` in `relaunch.ts`).
 */
const ORDERLY_EXIT_CODES = new Set(["0", "75"]);

/** How long a launch may sit at one step before a quit there is someone giving up on it. */
const GAVE_UP_AFTER_MS = 15_000;

/** A current log shorter than this may be missing the launches just before it, which are in the previous one. */
const FEW_LAUNCHES_BYTES = 8 * 1024;

/** The most of a log that is read, past the size it starts over at (`startup-stages.ts`). */
const MAX_READ_BYTES = 128 * 1024;

const LINE = /^(\S+) (\d+)@(\S+) \+\d+ms (.*)$/;
const STAGE = /^stage ([\w-]+)/;

export type PastLaunch = {
  /** `<pid>@<when it started>`, which names it on each of its lines. */
  id: string;
  lines: { at: string; text: string }[];
  pid: number;
  startedAt: string;
  version: string | undefined;
};

/** What a launch that should open the recovery window says has happened. */
export type RecoveryReason = "stopped-again" | "stopped-once" | "stopped-twice";

/** The launches in a stage log's text, oldest first. */
export function parseLaunches(text: string): PastLaunch[] {
  const launches = new Map<string, PastLaunch>();
  for (const line of text.split("\n")) {
    const [, at, pid, startedAt, said] = LINE.exec(line) ?? [];
    if (!at || !pid || !startedAt || said === undefined) {
      continue;
    }
    const id = `${pid}@${startedAt}`;
    let launch = launches.get(id);
    if (!launch) {
      launch = {
        id,
        lines: [],
        pid: Number(pid),
        startedAt,
        version: undefined,
      };
      launches.set(id, launch);
    }
    launch.lines.push({ at, text: said });
    if (said.startsWith(STARTUP_NOTES.version)) {
      launch.version = said.slice(STARTUP_NOTES.version.length);
    }
  }
  return [...launches.values()];
}

/**
 * The end of a log, at most {@link MAX_READ_BYTES} of it however long the file
 * has got: reading a file too big for memory would end the process, which
 * nothing here could catch.
 */
function readEnd(file: string): string {
  let fd: number | undefined;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- a bounded read on local disk, once before the app loads
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, MAX_READ_BYTES));
    // oxlint-disable-next-line studio/no-sync-content-read -- as above
    const read = fs.readSync(
      fd,
      buffer,
      0,
      buffer.length,
      size - buffer.length,
    );
    return buffer.toString("utf8", 0, read);
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

/** The launches the stage log still has, oldest first; none when it can't be read. */
export function readPastLaunches(diagnosticsDir: string): PastLaunch[] {
  const current = readEnd(path.join(diagnosticsDir, STARTUP_STAGES_FILE));
  return parseLaunches(
    current.length < FEW_LAUNCHES_BYTES
      ? readEnd(path.join(diagnosticsDir, PREVIOUS_STARTUP_STAGES_FILE)) +
          current
      : current,
  );
}

const has = (launch: PastLaunch, note: string) =>
  launch.lines.some(({ text }) => text === note);

/** Whether a launch set out to put up the recovery window. */
function showedRecovery(launch: PastLaunch) {
  return has(launch, STARTUP_NOTES.recovery);
}

/** Whether a launch was to show the recovery window and couldn't. */
function recoveryFailed(launch: PastLaunch) {
  return launch.lines.some(({ text }) =>
    text.startsWith(STARTUP_NOTES.recoveryFailed),
  );
}

/** Whether a launch threw, and said so. */
function failed(launch: PastLaunch) {
  return launch.lines.some(({ text }) => text.startsWith(STARTUP_NOTES.failed));
}

/**
 * Whether a launch was ended, rather than dying or failing: asked to quit, or
 * stopped while it waited for an answer, which says nothing of whether the app
 * can open. A quit of one that had sat at a step for a while is not on
 * purpose: its first window is up before the workspace opens, so a launch that
 * hangs there is closed like any other.
 */
function endedOnPurpose(launch: PastLaunch) {
  if (failed(launch)) {
    return false;
  }
  const [before, last] = launch.lines.slice(-2);
  if (!before || !last) {
    return false;
  }
  if (last.text === STARTUP_NOTES.asking) {
    return true;
  }
  return (
    last.text.startsWith(STARTUP_NOTES.exited) &&
    ORDERLY_EXIT_CODES.has(last.text.slice(STARTUP_NOTES.exited.length)) &&
    (before.text === STARTUP_NOTES.asking ||
      Date.parse(last.at) - Date.parse(before.at) < GAVE_UP_AFTER_MS)
  );
}

/** Whether `pid` is a process still running. */
function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Another user's process, which is there all the same.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** When the computer last started, as a time. */
function bootTime() {
  return Date.now() - os.uptime() * 1000;
}

export type LaunchContext = {
  /** When the computer last started, as a time. */
  bootedAt?: number;
  isAlive?: (pid: number) => boolean;
  /** This launch's own id, whose lines are left out; undefined to count it. */
  launchId: string | undefined;
  version: string;
};

/**
 * This version's launches since the app last opened that say something about
 * whether it can, newest first: the ones that died or failed, and the ones
 * that put up the recovery window. Left out are a launch still running, one
 * that handed over to another, one that ended on purpose or at a question, and
 * one cut off by the computer restarting.
 */
function failuresSinceLastStart(
  launches: readonly PastLaunch[],
  {
    bootedAt = bootTime(),
    isAlive = isRunning,
    launchId,
    version,
  }: LaunchContext,
): PastLaunch[] {
  const failures: PastLaunch[] = [];
  for (const launch of launches.toReversed()) {
    if (launch.id === launchId) {
      continue;
    }
    if (has(launch, STARTUP_NOTES.started) || launch.version !== version) {
      break;
    }
    if (has(launch, STARTUP_NOTES.handedOver)) {
      continue;
    }
    if (
      showedRecovery(launch) ||
      failed(launch) ||
      (!endedOnPurpose(launch) &&
        Date.parse(launch.startedAt) >= bootedAt &&
        !isAlive(launch.pid))
    ) {
      failures.push(launch);
    }
  }
  return failures;
}

/** Whether a recovery window is up in a process other than this launch's. */
export function isRecoveryElsewhere(
  launches: readonly PastLaunch[],
  context: LaunchContext,
): boolean {
  return launches.some(
    (launch) =>
      launch.id !== context.launchId &&
      !has(launch, STARTUP_NOTES.handedOver) &&
      isRecoveryUp(launch, context),
  );
}

/** Whether a launch is a recovery window still up in a process of its own. */
function isRecoveryUp(
  launch: PastLaunch,
  { bootedAt = bootTime(), isAlive = isRunning }: LaunchContext,
) {
  return (
    showedRecovery(launch) &&
    // One from before the computer last started is gone, whatever has its
    // process id since.
    Date.parse(launch.startedAt) >= bootedAt &&
    !failed(launch) &&
    !launch.lines.some(({ text }) => text.startsWith(STARTUP_NOTES.exited)) &&
    isAlive(launch.pid)
  );
}

/**
 * Whether this launch opens the recovery window, and what it says: after a
 * launch that threw, after two in a row that died, or after one more that
 * died since the window was last up. The launch right after the window always tries the app, so
 * Try again does, and so does opening the app again once the window was
 * closed. While the window is up, another launch goes to it.
 */
export function recoveryReason(
  launches: readonly PastLaunch[],
  context: LaunchContext,
): RecoveryReason | undefined {
  // A launch that can't write the log can't say it showed the window either,
  // so the next would read the same failures and show it again, for good.
  if (!launches.some(({ id }) => id === context.launchId)) {
    return undefined;
  }
  const [last, before] = failuresSinceLastStart(launches, context);
  if (!last) {
    return undefined;
  }
  if (showedRecovery(last)) {
    return isRecoveryUp(last, context) ? "stopped-twice" : undefined;
  }
  if (!before) {
    return failed(last) ? "stopped-once" : undefined;
  }
  return showedRecovery(before) ? "stopped-again" : "stopped-twice";
}

/**
 * Whether a launch that has just thrown can start the app again and have the
 * recovery window come up. Not when the log doesn't have this launch's
 * failure, so the next would not know of it, and not when the launch before
 * it, or this one, was to be the window and wasn't: starting again would go
 * around for good.
 */
export function nextLaunchOpensRecovery(
  launches: readonly PastLaunch[],
  context: LaunchContext,
): boolean {
  const own = launches.find(({ id }) => id === context.launchId);
  const [before] = failuresSinceLastStart(launches, context);
  return (
    own !== undefined &&
    failed(own) &&
    !showedRecovery(own) &&
    !(before && (failed(before) || recoveryFailed(before)))
  );
}

/** Whether the app has opened since a launch began, in a process other than its own. */
export function hasOpenedSince(
  launches: readonly PastLaunch[],
  launchId: string,
): boolean {
  const startedAt = Date.parse(launchId.slice(launchId.indexOf("@") + 1));
  return launches.some(
    (launch) =>
      has(launch, STARTUP_NOTES.started) &&
      Date.parse(launch.startedAt) > startedAt,
  );
}

/**
 * The launch just before this one, when it died while starting and the
 * recovery window has not already offered to send its log.
 */
export function unreportedFailure(
  launches: readonly PastLaunch[],
  context: LaunchContext,
): PastLaunch | undefined {
  const [last] = failuresSinceLastStart(launches, context);
  return last && !showedRecovery(last) ? last : undefined;
}

/** Whether the process `pid` was a launch that never opened the app. */
export function neverOpened(
  pid: number | undefined,
  launches: readonly PastLaunch[],
  context: LaunchContext,
): boolean {
  return failuresSinceLastStart(launches, context).some(
    (launch) => launch.pid === pid,
  );
}

/** The last two launches that died or failed, oldest first, whose steps a report carries. */
export function launchesToReport(
  launches: readonly PastLaunch[],
  context: LaunchContext,
): PastLaunch[] {
  return failuresSinceLastStart(launches, context)
    .filter((launch) => !showedRecovery(launch) || failed(launch))
    .slice(0, 2)
    .toReversed();
}

/** The last stage a launch began before it stopped, not counting the recovery window. */
export function stageOf(launch: PastLaunch): string | undefined {
  return launch.lines
    .filter(({ text }) => text !== STARTUP_NOTES.recovery)
    .map(({ text }) => STAGE.exec(text)?.[1])
    .findLast((stage) => stage !== undefined);
}
