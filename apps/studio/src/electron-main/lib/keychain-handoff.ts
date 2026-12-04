/**
 * Lets the new Instrument (3.0, another bundle identifier) read this build's
 * Safe Storage item in the login keychain, where Chromium keeps the password
 * behind safeStorage and the encrypted cookies. Its ACL trusts only this
 * app, so without the handoff 3.0 asks for it at its first launch, twice
 * unless the person picks Always Allow, and a Deny loses the cookies.
 *
 * The helper beside the app's executable (native/mac-helper/keychain-handoff)
 * does the keychain work, signed with this app's identifier so the item
 * trusts it. It keeps the password in a stash item while it replaces the
 * main one; a marker file in userData says a handoff started and its stash
 * may be left, and while it is there every launch first has the helper put
 * the main item back from the stash. The marker counts the helper's runs:
 * after three that left it standing (a locked keychain, or one whose password
 * is out of sync with the login password), launches stop trying and Install
 * goes to the fallback card.
 */
import { MAC_KEYCHAIN_HANDOFF } from "@instrument-org/shared";
import { app } from "electron";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** How long the helper may take; it normally takes a few tens of milliseconds. */
const KEYCHAIN_HANDOFF_TIMEOUT_MS = 20_000;

/** The install's log in userData, which the swap script also writes. */
export const INSTALL_LOG_NAME = "instrument-3-install.log";

const PENDING_MARKER_NAME = "keychain-handoff-pending";

/** How many runs of the helper a pending handoff gets before it is given up. */
const KEYCHAIN_HANDOFF_ATTEMPTS = 3;

/** How a run of the helper ended. */
export type HelperResult = {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
};

export type RunHelper = (file: string, args: string[]) => Promise<HelperResult>;
export type RunHelperSync = (file: string, args: string[]) => HelperResult;

/** What the helper reported, or why it didn't. */
export type KeychainHandoffOutcome =
  | "failed"
  | "gave-up"
  | "handed-over"
  | "nothing-to-hand-over"
  | "nothing-to-restore"
  | "restored"
  | "timed-out"
  | "unavailable";

/** The helper and the marker a handoff leaves until it finishes. */
export type KeychainHandoffPaths = { helper: string; marker: string };

/** The outcomes after which no stash is left to restore from. */
const SETTLED: ReadonlySet<KeychainHandoffOutcome> = new Set([
  "handed-over",
  "nothing-to-hand-over",
  "nothing-to-restore",
  "restored",
]);

function defaultPaths(): KeychainHandoffPaths {
  return {
    helper: path.join(path.dirname(process.execPath), MAC_KEYCHAIN_HANDOFF),
    marker: path.join(userDataDir(), PENDING_MARKER_NAME),
  };
}

// Read before `setup-environment` applies the same override at launch.
function userDataDir() {
  return process.env.ELECTRON_USER_DATA_DIR ?? app.getPath("userData");
}

const runHelper: RunHelper = (file, args) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: KEYCHAIN_HANDOFF_TIMEOUT_MS },
      (error, stdout, stderr) => {
        resolve({
          exitCode: error
            ? typeof error.code === "number"
              ? error.code
              : null
            : 0,
          output: `${stdout}${stderr}`.trim(),
          timedOut: Boolean(error?.killed),
        });
      },
    );
  });

const runHelperSync: RunHelperSync = (file, args) => {
  const result = spawnSync(file, args, {
    encoding: "utf8",
    timeout: KEYCHAIN_HANDOFF_TIMEOUT_MS,
  });
  return {
    exitCode: result.status,
    output: `${result.stdout}${result.stderr}`.trim(),
    timedOut: Boolean(
      result.error &&
      "code" in result.error &&
      result.error.code === "ETIMEDOUT",
    ),
  };
};

/** The outcome a run of the helper reported on its last `result:` line. */
export function helperOutcome(result: HelperResult): KeychainHandoffOutcome {
  if (result.timedOut) {
    return "timed-out";
  }
  const reported = [...result.output.matchAll(/^result: ([\w-]+)$/gm)].at(
    -1,
  )?.[1];
  const outcome = [...SETTLED].find((each) => each === reported);
  return result.exitCode === 0 && outcome ? outcome : "failed";
}

/**
 * How many runs of the helper the pending handoff at `marker` has had, or 0
 * when none is pending.
 */
export function pendingAttempts(marker: string): number {
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- a few bytes in userData, on local disk
    const attempts = Number.parseInt(fs.readFileSync(marker, "utf8"), 10);
    // A marker an earlier build of this file wrote has no count.
    return Number.isFinite(attempts) ? attempts : 1;
  } catch {
    return 0;
  }
}

/**
 * Counts a run of the helper on the marker, which says a stash may be left
 * until a run settles. The handoff restores on failure by itself, so a marker
 * that can't be written loses only the launch's restore after a crash.
 */
function countAttempt(marker: string, attempts: number) {
  try {
    fs.writeFileSync(marker, `${attempts.toString()}\n`);
  } catch {
    // See above.
  }
}

/**
 * A handoff's outcome and the helper's output, the restore that followed a
 * failed one, and whether a stash is left (`settled` false).
 */
export type KeychainHandoff = {
  outcome: KeychainHandoffOutcome;
  output: string;
  restore?: { outcome: KeychainHandoffOutcome; output: string };
  settled: boolean;
};

/**
 * Has the helper let the app at `newApp` read the Safe Storage item. When
 * the handoff fails or times out, the helper runs again with `--restore`, so
 * the item is whole before this app quits. Gives up without running once a
 * pending handoff has had its attempts. Never throws.
 */
export async function handOverKeychainItem({
  name = app.getName(),
  newApp,
  paths = defaultPaths(),
  run = runHelper,
}: {
  name?: string;
  newApp: string;
  paths?: KeychainHandoffPaths;
  run?: RunHelper;
}): Promise<KeychainHandoff> {
  if (!fs.existsSync(paths.helper)) {
    return {
      outcome: "unavailable",
      output: `no helper at ${paths.helper}`,
      settled: true,
    };
  }
  const attempts = pendingAttempts(paths.marker);
  if (attempts >= KEYCHAIN_HANDOFF_ATTEMPTS) {
    return {
      outcome: "gave-up",
      output: `the helper ran ${attempts.toString()} times and left a stash`,
      settled: false,
    };
  }
  countAttempt(paths.marker, attempts + 1);
  const result = await run(paths.helper, ["--name", name, newApp]);
  const outcome = helperOutcome(result);
  if (SETTLED.has(outcome)) {
    fs.rmSync(paths.marker, { force: true });
    return { outcome, output: result.output, settled: true };
  }
  const restored = await run(paths.helper, ["--name", name, "--restore"]);
  const restoreOutcome = helperOutcome(restored);
  const settled = SETTLED.has(restoreOutcome);
  if (settled) {
    fs.rmSync(paths.marker, { force: true });
  }
  return {
    outcome,
    output: result.output,
    restore: { outcome: restoreOutcome, output: restored.output },
    settled,
  };
}

/**
 * Puts the Safe Storage item back from the helper's stash when a handoff
 * started and didn't finish, before anything in this launch reads the item.
 * Costs a file check when no handoff is pending, and runs nothing once the
 * pending one has had its attempts. Writes what happened to the install's
 * log, since the app's own log isn't set up yet.
 */
export function restoreKeychainItemAtLaunch({
  name = app.getName(),
  paths = defaultPaths(),
  run = runHelperSync,
  logFile = path.join(userDataDir(), INSTALL_LOG_NAME),
}: {
  logFile?: string;
  name?: string;
  paths?: KeychainHandoffPaths;
  run?: RunHelperSync;
} = {}): KeychainHandoffOutcome | undefined {
  if (!fs.existsSync(paths.marker) || !fs.existsSync(paths.helper)) {
    return undefined;
  }
  const attempts = pendingAttempts(paths.marker);
  if (attempts >= KEYCHAIN_HANDOFF_ATTEMPTS) {
    return "gave-up";
  }
  countAttempt(paths.marker, attempts + 1);
  const result = run(paths.helper, ["--name", name, "--restore"]);
  const outcome = helperOutcome(result);
  if (SETTLED.has(outcome)) {
    fs.rmSync(paths.marker, { force: true });
  }
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- userData is on local disk, and the launch waits on this anyway
    fs.appendFileSync(
      logFile,
      `${new Date().toISOString()} keychain restore at launch: ${outcome}\n${result.output}\n`,
    );
  } catch {
    // Only the record is lost.
  }
  return outcome;
}
