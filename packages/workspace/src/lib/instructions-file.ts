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

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
