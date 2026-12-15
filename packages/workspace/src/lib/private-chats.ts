import fs from "node:fs/promises";
import path from "node:path";

import { type WorkspaceActorRef } from "../machines/workspace";
import { ChatIdSchema } from "../schemas/chat-id";
import { type WorkspaceConfig } from "../types";
import { chatGone } from "./chat-gone";
import {
  privateChatIds,
  privateChatsDir,
  privateChatsDirIn,
  privateSessionDir,
} from "./record-folders";
import { deletePrivateChat } from "./trash-chat";

/**
 * Deletes every private chat as the private session ends: each one's agents
 * stopped, its records and its work folder deleted, and the index forgets
 * it. A chat whose folders would not go is forgotten all the same, and its
 * folders are left for the next launch's sweep (`sweepPrivateSession`).
 */
export async function deletePrivateChats({
  workspaceConfig,
  workspaceRef,
}: {
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}): Promise<void> {
  const left = await Promise.all(
    privateChatIds().map(async (id) => {
      const deleted = await deletePrivateChat({
        id,
        workspaceConfig,
        workspaceRef,
      });
      if (deleted.isOk()) {
        return false;
      }
      workspaceConfig.captureException(deleted.error);
      await chatGone(id);
      return true;
    }),
  );
  // A chat made while these went is the next session's.
  if (!left.includes(true) && privateChatIds().length === 0) {
    await fs.rm(privateChatsDir(), { force: true, recursive: true });
  }
}

/**
 * What a private session left when the app did not end it (a crash, a
 * forced quit), removed at launch before the chat index is read: the work
 * folder of every chat in `private/chats/`, then the machine folder's
 * `private/` whole, its drafts included.
 */
export async function sweepPrivateSession({
  machineDir,
  workFoldersDir,
}: {
  machineDir: string;
  workFoldersDir: string;
}): Promise<void> {
  let names: string[] = [];
  try {
    names = (
      await fs.readdir(privateChatsDirIn(machineDir), { withFileTypes: true })
    )
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    // No private session left anything.
  }
  for (const name of names) {
    // Only a name that is a chat's names a work folder of one.
    if (ChatIdSchema.safeParse(name).success) {
      await fs.rm(path.join(workFoldersDir, name), {
        force: true,
        recursive: true,
      });
    }
  }
  await fs.rm(privateSessionDir(machineDir), { force: true, recursive: true });
}
