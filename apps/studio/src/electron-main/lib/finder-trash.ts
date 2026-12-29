import { execFile } from "node:child_process";
import { promisify } from "node:util";

/**
 * Finder's own delete, which moves a file to the Trash as the person's
 * Delete in Finder does, and answers where it landed: iCloud Drive's Trash
 * for a file iCloud keeps. The path comes past `--` as the script's one
 * value, so nothing in it is read as AppleScript. The variable can't be named
 * `target`: Finder has a property by that name, so inside its `tell` the script
 * asked for that instead and failed with -1728.
 */
// oxlint-disable-next-line studio/no-os-words -- AppleScript run only on macOS
export const FINDER_DELETE = `on run argv
  set theItem to (POSIX file (item 1 of argv)) as alias
  with timeout of 30 seconds
    tell application "Finder" to set landed to delete theItem
  end timeout
  return POSIX path of (landed as alias)
end run`;

/**
 * The system's runner, started by the app, so the Apple Event it sends is
 * the app's: macOS asks once whether Instrument may control Finder.
 */
const OSASCRIPT_PATH = "/usr/bin/osascript";

/**
 * Longer than the script's own timeout, so Finder's answer, or its
 * timeout's error, comes back before the runner is stopped.
 */
const RUN_TIMEOUT_MS = 40_000;

/**
 * Moves the thing at `at` to the Trash through Finder, and answers where it
 * landed. Throws where Finder refused, timed out, or the person did not let
 * the app control it.
 */
export async function trashWithFinder(at: string): Promise<string> {
  const { stdout } = await promisify(execFile)(
    OSASCRIPT_PATH,
    ["-e", FINDER_DELETE, "--", at],
    { timeout: RUN_TIMEOUT_MS },
  );
  const landed = stdout.trim();
  if (landed === "") {
    // oxlint-disable-next-line studio/no-os-words -- thrown only on macOS
    throw new Error("Finder did not say where it moved it.");
  }
  // An alias to a folder ends in a slash, which the journal's paths don't.
  return landed.length > 1 ? landed.replace(/\/$/, "") : landed;
}
