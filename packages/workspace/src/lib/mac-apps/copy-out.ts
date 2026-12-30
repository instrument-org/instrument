import { execFile } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { numberedName, safeName } from "../folder-name";
import { ToolRefusal } from "./tool";

const run = promisify(execFile);

/** Refuses unless `to`, where a tool's copies go, is a folder already there. */
export async function checkCopiesFolder(to: string): Promise<void> {
  const isFolder = await fs.stat(to).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
  if (!isFolder) {
    throw new ToolRefusal(`${to} is not a folder. Make it first.`);
  }
}

/**
 * Copies `file` into `to` as `name` with the file's own extension, a number
 * added where that name is taken, and answers with the copy's path.
 */
export async function copyNamed(
  file: string,
  name: string,
  to: string,
): Promise<string> {
  const base = safeName(name);
  const extension = path.extname(file);
  for (let suffix = 1; ; suffix += 1) {
    const numbered = suffix === 1 ? base : numberedName(base, suffix);
    const copy = path.join(to, `${numbered}${extension}`);
    try {
      await fs.copyFile(
        file,
        copy,
        constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
      );
      return copy;
    } catch (error) {
      if (codeOf(error) !== "EEXIST") {
        throw error;
      }
    }
  }
}

const QUARANTINE = "com.apple.quarantine";

/**
 * Gives `copy` macOS's mark of a file that came from someone else, where
 * `file` has it, which Node's copy leaves behind: with it, macOS checks a
 * program before it first opens. A copy that can't be marked is deleted.
 */
export async function keepQuarantine(
  file: string,
  copy: string,
): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }
  const mark = await run("/usr/bin/xattr", ["-p", QUARANTINE, file]).then(
    ({ stdout }) => stdout.trim(),
    // It exits with an error where the file has no such mark.
    () => undefined,
  );
  if (mark === undefined) {
    return;
  }
  try {
    // xattr can't write to a read-only file, which a copy of one is.
    await fs.chmod(copy, (await fs.stat(copy)).mode | 0o200);
    await run("/usr/bin/xattr", ["-w", QUARANTINE, mark, copy]);
  } catch (error) {
    await fs.rm(copy, { force: true });
    throw error;
  }
}

/** The system's code for a file error, such as `ENOENT`. */
export function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}
