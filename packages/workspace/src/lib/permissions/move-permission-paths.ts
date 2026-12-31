import { publisher } from "../../rpc/publisher";
import { ChatIdSchema } from "../../schemas/chat-id";
import { updateJsonRecord } from "../json-record-file";
import { recordChanged } from "../record-changes";
import {
  pathAfterMoves,
  type PathMove,
  permissionsAfterMove,
} from "../rewrite-stored-paths";
import { permissionsFile } from "./permissions-file";

/**
 * Writes Settings › Permissions where files and folders renamed or moved
 * while the workspace runs are now, so a rule or a chat's grant stays on what
 * the person set it on. `moves` are ones just made, in order, so each path
 * under a `from` follows it even where something new already stands there.
 * Each chat whose own grants moved is told, and an open Permissions page. A
 * move at launch is written by `rewriteStoredPaths`.
 */
export async function movePermissionPaths(
  moves: readonly PathMove[],
): Promise<void> {
  const { chats, rewritten } = await writePermissionPaths(
    permissionsFile(),
    pathAfterMoves(moves),
  );
  if (rewritten > 0) {
    publisher.publish("permissions.changed", null);
  }
  for (const id of chats) {
    const chat = ChatIdSchema.safeParse(id);
    if (chat.success) {
      recordChanged(chat.data, "settings");
    }
  }
}

/** Writes every path in the permissions file as `where` answers it, and answers how many moved and the chats with one that did. */
export async function writePermissionPaths(
  file: string,
  where: (hostPath: string) => string,
): Promise<{ chats: string[]; rewritten: number }> {
  let chats: string[] = [];
  let rewritten = 0;
  await updateJsonRecord(file, (held) => {
    const moved = permissionsAfterMove(held, where);
    ({ chats, rewritten } = moved);
    return rewritten > 0 ? moved.next : undefined;
  });
  return { chats, rewritten };
}
