import fs from "node:fs";
import path from "node:path";

import {
  finishPutBackAsides,
  mergePutBackAside,
  putBackAsideDir,
} from "../chat-files";
import { type CopierClient } from "../copier-client";

/**
 * How a chat's records leave the local copy for the system Trash and come
 * back from it, and what the copier is told at each step, so it takes the
 * chat out of the workspace folder and sends it again
 * (`localRecordsLayout`'s `trashed/`).
 */

type TrashListener = Pick<
  CopierClient,
  "chatPutBack" | "chatTrashed" | "chatTrashing"
>;

/** Moves a chat's records out of the local copy with `move`, answering what it answers. */
export async function trashRecords<T>(
  chat: string,
  copier: TrashListener | undefined,
  move: () => Promise<T>,
): Promise<T> {
  copier?.chatTrashing(chat);
  let moved: T;
  try {
    moved = await move();
  } catch (error) {
    copier?.chatPutBack(chat);
    throw error;
  }
  copier?.chatTrashed(chat);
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
  moveBack,
  onError,
}: {
  chat: string;
  chatsDir: string;
  copier: TrashListener | undefined;
  moveBack: () => Promise<void>;
  /** Told of the folder made meanwhile not going back where it was. */
  onError: (error: unknown) => void;
}): Promise<void> {
  const here = path.join(chatsDir, chat);
  // One an earlier put back of the chat left when the app ended.
  await finishPutBackAsides(chatsDir, chat);
  let cameBack: string | undefined;
  if (fs.existsSync(here)) {
    copier?.chatTrashing(chat);
    cameBack = putBackAsideDir(chatsDir, chat);
    await fs.promises.rename(here, cameBack);
  } else {
    copier?.chatPutBack(chat);
  }
  try {
    await moveBack();
  } catch (error) {
    if (cameBack !== undefined) {
      await fs.promises.rename(cameBack, here).catch(onError);
      copier?.chatPutBack(chat);
    }
    throw error;
  }
  if (cameBack !== undefined) {
    await mergePutBackAside(chatsDir, chat, cameBack);
  }
  copier?.chatPutBack(chat);
}
