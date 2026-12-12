import os from "node:os";
import path from "node:path";

// The process's own environment object. While a shell script runs, just-bash
// swaps `process.env` for a proxy that throws on any read, and code running
// under it asks for the home folder.
const env = process.env;

/**
 * A copy of the app started for testing, named by `INSTRUMENT_TEST_COPY`. An
 * absolute path is the copy's own app data folder, and `<path>-home` beside it
 * stands in for the home folder: its chats' work folders and its finished
 * work go there, and setup offers folders in it. Beside rather than inside,
 * since agents are kept out of the app's data. `1` keeps the computer's own
 * data, for a test machine's installed app. Either way the copy never checks
 * for updates on its own and is never counted as a copy in use.
 *
 * Any other value throws, so a relative path or a typo can't start a copy on
 * someone's real data.
 */
export function testCopy(): { folder: string | undefined } | undefined {
  const value = env.INSTRUMENT_TEST_COPY;
  if (!value) {
    return undefined;
  }
  if (value === "1") {
    return { folder: undefined };
  }
  if (path.isAbsolute(value)) {
    return { folder: path.resolve(value) };
  }
  throw new Error(
    `INSTRUMENT_TEST_COPY is "${value}": it takes an absolute path for the copy's own folder, or 1 to keep this computer's data`,
  );
}

/** The home folder as this copy sees it: a test copy's `<folder>-home`, or the person's own. */
export function homeFolder(): string {
  const folder = testCopy()?.folder;
  return folder ? `${folder}-home` : os.homedir();
}
