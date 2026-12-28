import fs from "node:fs";

/** A name in short form, as `INSTRU~1` or `REPORT~2.HTM`. */
const SHORT_NAME = /(?:^|[\\/])[^\\/]{1,6}~\d+(?:\.[^\\/]{0,3})?(?=[\\/]|$)/;

/**
 * Writes the temp folder out in full in `env`, which every child process
 * inherits. Windows gives an account whose folder name is over 8 characters
 * a temp folder in short form (`C:\Users\WINDOW~1\AppData\Local\Temp`), and a
 * path compared with one spelled the other way reads as another folder.
 *
 * A variable with no short name in it is left alone, and so is one that can't
 * be resolved or that leads to a network folder (a mapped drive's), which
 * `cmd` can't work in.
 */
export function writeTempFolderInFull(env: NodeJS.ProcessEnv = process.env) {
  for (const name of ["TEMP", "TMP"]) {
    const folder = env[name];
    if (folder === undefined || !SHORT_NAME.test(folder)) {
      continue;
    }
    try {
      const full = fs.realpathSync.native(folder);
      if (!full.startsWith("\\\\")) {
        env[name] = full;
      }
    } catch {
      // Nothing there, or a drive that can't say: the short form still works.
    }
  }
}
