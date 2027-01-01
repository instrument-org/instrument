import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const PACKAGE_DIR = path.resolve(import.meta.dirname, "../..");

/**
 * The folder every eval's results go in, each run in one of its own: the
 * folder this computer names as `INSTRUMENT_EVAL_RESULTS_DIR` in its own
 * `packages/workspace/.env`, else `eval-results.local` in this checkout.
 *
 * Results are kept for good and hold a copy of each run's work folder, with
 * whatever the agent installed or downloaded there, so a computer with room
 * off its boot disk keeps them there.
 *
 * The named folder has to exist already, for the reason `eval-tmpdir.ts`
 * gives: making it while its drive is not mounted would fill the boot disk.
 */
export function evalResultsDir(
  named = process.env.INSTRUMENT_EVAL_RESULTS_DIR,
): string {
  const inCheckout = path.join(PACKAGE_DIR, "eval-results.local");
  if (!named) {
    return inCheckout;
  }
  if (fs.existsSync(named)) {
    return path.resolve(named);
  }
  process.stderr.write(
    `INSTRUMENT_EVAL_RESULTS_DIR names ${named}, which does not exist (is its drive mounted?), so results go in ${inCheckout}.\n`,
  );
  return inCheckout;
}

/** `file` as a run prints it: relative inside the working directory, else whole. */
export function printedPath(file: string, from = process.cwd()): string {
  const relative = path.relative(from, file);
  return relative.startsWith("..") || path.isAbsolute(relative)
    ? file
    : `.${path.sep}${relative}`;
}

/** `file` as a shell takes it in a command to paste: quoted where it has to be. */
export function shellPath(file: string): string {
  return /^[\w./~:@%+=,-]+$/.test(file)
    ? file
    : `'${file.replaceAll("'", String.raw`'\''`)}'`;
}

/** The results folder a run's output names, which may have spaces in it. */
export function resultsDirIn(output: string): string | undefined {
  return /Results\s*:\s*(\S.*?)\s*$/m.exec(output)?.[1];
}
