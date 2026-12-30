import fs from "node:fs";
import path from "node:path";

import {
  finishPutBackAsides,
  mergePutBackAside,
  putBackAsideDir,
} from "../chat-files";
import { type CopierClient } from "../copier-client";
import { localRecordsLayout } from "../local-layout";

/**
 * How a build that deletes by the Trash moves a chat's records out of the
 * local copy and back, with the note that has the copier take the chat out
 * of the workspace folder and send it again (`localRecordsLayout`'s
 * `trashed/`).
 */

/** Writes the note that a chat is on its way to the Trash, before its local copy goes. */
export function writeTrashedNote(machineDir: string, chat: string): void {
  const { trashedDir } = localRecordsLayout(machineDir);
  fs.mkdirSync(trashedDir, { recursive: true });
  fs.writeFileSync(path.join(trashedDir, chat), "");
}

/** Takes the note away: the chat is back, or never left. */
export function removeTrashedNote(machineDir: string, chat: string): void {
  fs.rmSync(path.join(localRecordsLayout(machineDir).trashedDir, chat), {
    force: true,
  });
}

/** This computer's machine folder, and its copier, which is asked to look at once. */
interface Trashing {
  copier: Pick<CopierClient, "look"> | undefined;
  machineDir: string;
}

/** Moves a chat's records out of the local copy with `move`, answering what it answers. */
export async function trashRecords<T>(
  chat: string,
  { copier, machineDir }: Trashing,
  move: () => Promise<T>,
): Promise<T> {
  writeTrashedNote(machineDir, chat);
  let moved: T;
  try {
    moved = await move();
  } catch (error) {
    removeTrashedNote(machineDir, chat);
    copier?.look();
    throw error;
  }
  copier?.look();
  return moved;
}

/**
 * Brings a chat's records back into the local copy with `moveBack`. A
 * folder of the chat made while it was in the Trash (another device wrote in
 * it, and the copier took that in) is moved out of the way under a temporary
 * name the copier passes over, and merged into what comes back; the copier
 * leaves the chat alone meanwhile. Throws what `moveBack` does, with that
 * folder where it was.
 */
export async function putBackRecords({
  chat,
  chatsDir,
  copier,
  machineDir,
  moveBack,
  onError,
}: Trashing & {
  chat: string;
  chatsDir: string;
  moveBack: () => Promise<void>;
  /** Told of the folder made meanwhile not going back where it was. */
  onError: (error: unknown) => void;
}): Promise<void> {
  const here = path.join(chatsDir, chat);
  // One an earlier put back of the chat left when the app ended.
  await finishPutBackAsides(chatsDir, chat);
  let cameBack: string | undefined;
  if (fs.existsSync(here)) {
    writeTrashedNote(machineDir, chat);
    cameBack = putBackAsideDir(chatsDir, chat);
    await fs.promises.rename(here, cameBack);
  } else {
    removeTrashedNote(machineDir, chat);
    copier?.look();
  }
  try {
    await moveBack();
  } catch (error) {
    if (cameBack !== undefined) {
      await fs.promises.rename(cameBack, here).catch(onError);
      removeTrashedNote(machineDir, chat);
      copier?.look();
    }
    throw error;
  }
  if (cameBack !== undefined) {
    await mergePutBackAside(chatsDir, chat, cameBack);
  }
  removeTrashedNote(machineDir, chat);
  copier?.look();
}
