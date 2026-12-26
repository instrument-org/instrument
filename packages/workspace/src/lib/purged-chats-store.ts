import { type ChatId } from "../schemas/chat-id";
import { purgedKey } from "./purged-chats";
import { type MadeOver } from "./records/deletion";
import { heldStore } from "./synced-store/held-stores";
import { getWorkspaceConfig } from "./workspace-config";

/** Writes this computer's entry for a chat it is about to remove: what the deletes it carries out had read (`purged-chats.ts`). */
export async function recordPurge(
  chat: ChatId,
  { archivedAt, read }: MadeOver,
): Promise<void> {
  const store = await heldStore("purged");
  await store.apply([
    {
      key: purgedKey(chat, getWorkspaceConfig().deviceId),
      t: "set",
      value: {
        ...(archivedAt && { archived: { at: archivedAt.toISOString() } }),
        read,
      },
    },
  ]);
}
