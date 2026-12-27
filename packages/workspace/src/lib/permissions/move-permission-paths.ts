import { ChatIdSchema } from "../../schemas/chat-id";
import { updateJsonRecord } from "../json-record-file";
import { recordChanged } from "../record-changes";
import {
  movedTo,
  type PathMove,
  permissionsAfterMove,
} from "../rewrite-stored-paths";
import { permissionsFile } from "./permissions-file";

/**
 * Writes Settings › Permissions where a file or folder renamed or moved
 * while the workspace runs is now, so a rule or a chat's grant stays on what
 * the person set it on. Each chat whose own grants moved is told. A move at
 * launch is written by `rewriteStoredPaths`.
 */
export async function movePermissionPaths(move: PathMove): Promise<void> {
  let chats: string[] = [];
  await updateJsonRecord(permissionsFile(), (held) => {
    const moved = permissionsAfterMove(held, (hostPath) =>
      movedTo(hostPath, [move]),
    );
    ({ chats } = moved);
    return moved.rewritten > 0 ? moved.next : undefined;
  });
  for (const id of chats) {
    const chat = ChatIdSchema.safeParse(id);
    if (chat.success) {
      recordChanged(chat.data, "settings");
    }
  }
}
