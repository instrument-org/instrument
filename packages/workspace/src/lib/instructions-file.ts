import fs from "node:fs";
import path from "node:path";

import { CLAUDE_FILE_NAME, PROJECT_FILE_NAME } from "../constants";
import { readText } from "./workspace-files";

/**
 * A folder's instructions file as read: its `AGENTS.md`, or its `CLAUDE.md`
 * where it has no `AGENTS.md`, never both. Nothing where it has neither; an
 * error other than the file not being there is thrown, so a file that cannot
 * be read just now is never taken for one that is gone.
 */
export async function readInstructionsFile(
  folder: string,
): Promise<{ file: string; text: string } | undefined> {
  for (const name of [PROJECT_FILE_NAME, CLAUDE_FILE_NAME]) {
    const file = path.join(folder, name);
    try {
      return { file, text: await readText(file) };
    } catch (error) {
      if (!isMissing(error)) {
        throw error;
      }
    }
  }
  return undefined;
}

/**
 * The instructions file in a folder: its `AGENTS.md`, or its `CLAUDE.md`
 * where it has none, by its path; nothing where it has neither.
 */
export async function instructionsFileIn(
  folder: string,
): Promise<string | undefined> {
  for (const name of [PROJECT_FILE_NAME, CLAUDE_FILE_NAME]) {
    const file = path.join(folder, name);
    if (
      await fs.promises.stat(file).then(
        () => true,
        () => false,
      )
    ) {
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

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
