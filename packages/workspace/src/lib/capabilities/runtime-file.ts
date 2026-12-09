import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { sessionLayout } from "../session-layout";
import { shellPath } from "../shell-path";
import { reachedPath } from "../workspace-fs-layout";

/**
 * Writes a file the app loads into the programs a chat runs, whenever what
 * is there differs, so a build's copy replaces an older one and a deleted
 * file comes back. Renamed into place, so a program starting at the same
 * moment reads the old file or the new one, never half of one.
 */
export async function writeRuntimeFile(
  file: string,
  content: string,
  mode?: number,
): Promise<void> {
  const current = await fs.readFile(file, "utf8").catch(() => undefined);
  if (current === content) {
    return;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await replaceFile(file, content, mode);
}

/**
 * Writes a file into a folder the agent can change, such as a chat's
 * virtualenv, whenever what is there differs: made new beside it and
 * renamed over it, which replaces a link at the name rather than writing
 * through it to the file the link names. Written only where `chatId` may
 * write the folder where it really is, so a link at the folder leads the
 * app nowhere the chat could not write itself.
 */
export async function replaceFileIn(
  file: string,
  content: string,
  chatId: ChatId,
): Promise<void> {
  const folder = reachedPath(
    await sessionLayout({ chatId }),
    shellPath(path.dirname(file)),
    "write",
  );
  if ("refusal" in folder) {
    throw new Error(`${path.dirname(file)}: Permission denied`);
  }
  const reached = path.join(folder.hostPath, path.basename(file));
  const current = await fs.readFile(reached, "utf8").catch(() => undefined);
  if (current !== content) {
    await replaceFile(reached, content);
  }
}

async function replaceFile(
  file: string,
  content: string,
  mode?: number,
): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, content, {
    flag: "wx",
    ...(mode === undefined ? {} : { mode }),
  });
  await fs.rename(temporary, file).catch(async (error: unknown) => {
    await fs.rm(temporary, { force: true });
    throw error;
  });
}
