import fs from "node:fs";
import path from "node:path";

import { CLAUDE_FILE_NAME, PROJECT_FILE_NAME } from "../constants";
import { hostPathWithin } from "./host-path";
import {
  filePresence,
  FileNotAtHand,
  readTextPromptly,
  readWithin,
} from "./workspace-files";

/**
 * How long a read of an instructions file is given: the projects list and
 * every message sent wait on it, so a file a cloud service hasn't brought
 * down yet is passed over rather than waited for.
 */
const INSTRUCTIONS_READ_MS = 2000;

/**
 * A folder's instructions file as read: its `AGENTS.md`, or its `CLAUDE.md`
 * where it has no `AGENTS.md`, never both. Nothing where it has neither. One
 * that is there and not on this computer to read at once (still in the
 * cloud, or not read within `withinMs`) is `notAtHand`, by its path. Any
 * other error is thrown, so a file that cannot be read just now is never
 * taken for one that is gone.
 *
 * One whose links lead outside the folder is passed over as if it were not
 * there. The app reads it outside every sandbox and gives it to chats, and a
 * chat may write in the folder, so a link it leaves would read a file its
 * rules close.
 */
export async function readInstructionsFile(
  folder: string,
  withinMs = INSTRUCTIONS_READ_MS,
): Promise<
  { file: string; notAtHand: true } | { file: string; text: string } | undefined
> {
  for (const name of [PROJECT_FILE_NAME, CLAUDE_FILE_NAME]) {
    const file = path.join(folder, name);
    const started = Date.now();
    try {
      const real = await readWithin(
        realFileInside(folder, file),
        withinMs,
        () =>
          new FileNotAtHand(
            `${file} was not found within ${withinMs} ms`,
            "late",
          ),
      );
      if (real === undefined) {
        continue;
      }
      const left = Math.max(0, withinMs - (Date.now() - started));
      return { file, text: await readTextPromptly(real, left) };
    } catch (error) {
      if (error instanceof FileNotAtHand) {
        return { file, notAtHand: true };
      }
      if (!isMissing(error)) {
        throw error;
      }
    }
  }
  return undefined;
}

/**
 * The instructions file in a folder: its `AGENTS.md`, or its `CLAUDE.md`
 * where it has none, by its path; nothing where it has neither. One a cloud
 * service keeps by name only is there (`filePresence`), so nothing is made
 * over it.
 */
export async function instructionsFileIn(
  folder: string,
): Promise<string | undefined> {
  for (const name of [PROJECT_FILE_NAME, CLAUDE_FILE_NAME]) {
    const file = path.join(folder, name);
    const presence = await filePresence(file).catch(() => undefined);
    if (presence?.kind === "here" || presence?.kind === "in-cloud") {
      return file;
    }
  }
  return undefined;
}

/**
 * The folder's instructions file (`instructionsFileIn`), made as an empty
 * `AGENTS.md` where it has none, so the person can open it and write them.
 */
export async function createInstructionsFile(folder: string): Promise<string> {
  const found = await instructionsFileIn(folder);
  if (found !== undefined) {
    return found;
  }
  const file = path.join(folder, PROJECT_FILE_NAME);
  // Never over a file made since the look above.
  await fs.promises
    .writeFile(file, "", { flag: "wx" })
    .catch((error: unknown) => {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      ) {
        throw error;
      }
    });
  return file;
}

/**
 * Where a file in `folder` really is, links followed, or nothing where that
 * is outside the folder. A file with nothing at its path is answered as it
 * is spelled: one a cloud service keeps by name only is told by its reader.
 */
async function realFileInside(
  folder: string,
  file: string,
): Promise<string | undefined> {
  let real: string;
  try {
    real = await fs.promises.realpath(file);
  } catch (error) {
    if (isMissing(error)) {
      return file;
    }
    throw error;
  }
  const within = hostPathWithin(await fs.promises.realpath(folder), real);
  return within === null ? undefined : real;
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
