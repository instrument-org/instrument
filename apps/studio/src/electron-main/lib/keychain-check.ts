/**
 * What the Mac app learns about the login keychain's Safe Storage item at
 * launch, before anything reads it: the item where Chromium keeps the
 * password behind safeStorage and the encrypted cookies.
 *
 * The helper beside the app's executable (native/mac-helper/keychain-check)
 * does the keychain work, signed with this app's identifier so the item
 * trusts it as it trusts the app. It first puts the item back from the stash
 * a 2.x build's handoff leaves when it stops between deleting the item and
 * adding it again: Chromium makes a new key when it finds no item, which
 * leaves what the old one encrypted unreadable. Then it says whether this
 * app can read the item without the keychain asking, which is when the
 * keychain guide comes up (`windows/keychain-guide.ts`). Neither asks
 * anything of the person.
 */
import { MAC_KEYCHAIN_CHECK } from "@instrument-org/shared";
import { app } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { testCopy } from "@instrument-org/workspace/test-copy";

/**
 * How long the helper may take, which the launch waits for; it normally
 * takes a few milliseconds, more only when it restores.
 */
const KEYCHAIN_CHECK_TIMEOUT_MS = 5000;

/** The log a 2.x build's install of this app writes in userData, which the restore adds to. */
export const INSTALL_LOG_NAME = "instrument-3-install.log";

/** How a run of the helper ended. */
export type HelperResult = {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
};

export type RunHelper = (file: string, args: string[]) => Promise<HelperResult>;

/**
 * What the helper found: whether it put the item back from a stash, and
 * whether this app reads the item without asking (`readable`), the keychain
 * would ask (`asks`), there is no item (`missing`), or it couldn't tell.
 */
export type KeychainCheck = {
  item: "asks" | "failed" | "missing" | "readable";
  output: string;
  restore: "failed" | "nothing-to-restore" | "restored";
};

const ITEM_STATES = ["asks", "failed", "missing", "readable"] as const;
const RESTORE_OUTCOMES = ["failed", "nothing-to-restore", "restored"] as const;

const runHelper: RunHelper = (file, args) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: KEYCHAIN_CHECK_TIMEOUT_MS },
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

/** The last value the helper printed on a `<key>: ` line, when it is one of `values`. */
function reported<T extends string>(
  output: string,
  key: string,
  values: readonly T[],
): T | undefined {
  const value = [...output.matchAll(new RegExp(`^${key}: ([\\w-]+)$`, "gm"))]
    .at(-1)
    ?.at(1);
  return values.find((each) => each === value);
}

/** What a run of the helper reported, with `failed` for what it didn't. */
export function readKeychainCheck(result: HelperResult): KeychainCheck {
  const finished = result.exitCode === 0 && !result.timedOut;
  return {
    item:
      (finished && reported(result.output, "item", ITEM_STATES)) || "failed",
    output: result.timedOut
      ? `timed out after ${KEYCHAIN_CHECK_TIMEOUT_MS.toString()} ms\n${result.output}`
      : result.output,
    restore:
      (finished && reported(result.output, "restore", RESTORE_OUTCOMES)) ||
      "failed",
  };
}

// Read before `setup-environment` points a test copy at its own folder.
function userDataDir() {
  return testCopy()?.folder ?? app.getPath("userData");
}

/**
 * Runs the helper and reports what it found, or undefined where this build
 * has no helper. Writes a restore, or a run that couldn't tell, to the
 * install's log, since the app's own log isn't set up yet. Never rejects.
 */
export async function checkKeychainAtLaunch({
  helper = path.join(path.dirname(process.execPath), MAC_KEYCHAIN_CHECK),
  logFile = path.join(userDataDir(), INSTALL_LOG_NAME),
  name = app.getName(),
  run = runHelper,
}: {
  helper?: string;
  logFile?: string;
  name?: string;
  run?: RunHelper;
} = {}): Promise<KeychainCheck | undefined> {
  if (!fs.existsSync(helper)) {
    return undefined;
  }
  const check = readKeychainCheck(await run(helper, ["--name", name]));
  if (check.restore !== "nothing-to-restore" || check.item === "failed") {
    try {
      await fs.promises.appendFile(
        logFile,
        `${new Date().toISOString()} keychain check at launch: restore ${check.restore}, item ${check.item}\n${check.output}\n`,
      );
    } catch {
      // Only the record is lost.
    }
  }
  return check;
}
