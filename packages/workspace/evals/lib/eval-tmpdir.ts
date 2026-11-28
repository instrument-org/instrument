import "dotenv/config";
import fs from "node:fs";
import os from "node:os";

/**
 * Moves the run's temp folder off the boot disk when this computer names one.
 *
 * The runtime runs share is about 600 MB, a `--fresh-runtime` run builds
 * one more, and a full boot disk stalls the whole machine, so a computer
 * with room elsewhere (an external drive) names a folder there as
 * `INSTRUMENT_EVAL_TMPDIR` in its own `packages/workspace/.env`. What the
 * app keeps follows it: the shared runtime, workspaces, the disk gate's
 * free-space check, and the processes it starts, which inherit `TMPDIR`.
 *
 * The person's side stays in the system's temp folder ({@link systemTmpdir}):
 * the run's home, the folders a case plants in it, and the drives a case
 * stands in. An agent is handed those paths and works in them, so they look
 * like a person's, never like a folder beside the app's data or one on a
 * drive with a long, spaced name, which models garble.
 *
 * The folder has to exist already. A drive that is not mounted leaves its
 * mount point as an ordinary folder on the boot disk, so making the folder
 * would fill the very disk this avoids; the run keeps the system's temp
 * folder instead and says so once.
 */
const dir = process.env.INSTRUMENT_EVAL_TMPDIR;
// Read before `TMPDIR` moves, and handed on to the processes this run starts,
// whose `TMPDIR` is already the moved one. Unset means this is the first.
const firstProcess = process.env.INSTRUMENT_EVAL_SYSTEM_TMPDIR === undefined;
process.env.INSTRUMENT_EVAL_SYSTEM_TMPDIR ??= os.tmpdir();
if (dir) {
  if (fs.existsSync(dir)) {
    process.env.TMPDIR = dir;
    process.env.TEMP = dir;
    process.env.TMP = dir;
    if (firstProcess && /\s/u.test(dir)) {
      process.stderr.write(
        `\nWarning: INSTRUMENT_EVAL_TMPDIR names ${dir}, which has a space in it. Agents see that path in their work folder and the runtime's skills, and models garble spaced paths; name a folder without one.\n\n`,
      );
    }
  } else {
    process.stderr.write(
      `INSTRUMENT_EVAL_TMPDIR names ${dir}, which does not exist (is its drive mounted?), so this run uses the system's temp folder.\n`,
    );
    // Said once: the processes this run starts inherit the system's folder.
    delete process.env.INSTRUMENT_EVAL_TMPDIR;
  }
}

/**
 * The system's own temp folder, where `INSTRUMENT_EVAL_TMPDIR` never
 * reaches: the run's home and a case's stand-in drives go here.
 */
export function systemTmpdir(): string {
  return process.env.INSTRUMENT_EVAL_SYSTEM_TMPDIR ?? os.tmpdir();
}
