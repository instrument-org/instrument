import { ChatIdSchema } from "../../schemas/chat-id";
import { updateJsonRecord } from "../json-record-file";
import { recordChanged } from "../record-changes";
import {
  forgetMovesAhead,
  pathAfterMoves,
  type PathMove,
  permissionPathAfter,
  permissionsAfterMove,
  readMovesAhead,
} from "../rewrite-stored-paths";
import { permissionsFile, permissionsFileIn } from "./permissions-file";

/**
 * Writes Settings › Permissions where files and folders renamed or moved
 * while the workspace runs are now, so a rule or a chat's grant stays on what
 * the person set it on. `moves` are ones just made, in order, so each path
 * under a `from` follows it even where something new already stands there.
 * Each chat whose own grants moved is told. A move at launch is written by
 * `rewriteStoredPaths`.
 */
export async function movePermissionPaths(
  moves: readonly PathMove[],
): Promise<void> {
  const chats = await writePermissionPaths(permissionsFile(), (hostPath) =>
    pathAfterMoves(hostPath, moves),
  );
  for (const id of chats) {
    const chat = ChatIdSchema.safeParse(id);
    if (chat.success) {
      recordChanged(chat.data, "settings");
    }
  }
}

/**
 * The moves main noted (`noteMovesAhead`) and no run of the host has answered
 * for, written into Settings › Permissions as a run starts, before a chat can
 * read what a rule left on its old name would open. Once written they are
 * taken off the note, as main does for a move the host answered, so a rule
 * given since to a folder with an old name stays on that folder.
 */
export async function followMovesAhead(machineDir: string): Promise<void> {
  const problems: string[] = [];
  const moves = readMovesAhead(machineDir, problems);
  if (moves.length > 0) {
    await writePermissionPaths(permissionsFileIn(machineDir), (hostPath) =>
      permissionPathAfter(hostPath, moves),
    ).then(
      () => {
        problems.push(...forgetMovesAhead(machineDir, moves));
      },
      (error: unknown) => {
        problems.push(`left the permissions as they are (${String(error)})`);
      },
    );
  }
  for (const problem of problems) {
    console.error(`Moves noted ahead: ${problem}`);
  }
}

/** Writes every path in the permissions file as `where` answers it, and answers the chats with one that moved. */
async function writePermissionPaths(
  file: string,
  where: (hostPath: string) => string,
): Promise<string[]> {
  let chats: string[] = [];
  await updateJsonRecord(file, (held) => {
    const moved = permissionsAfterMove(held, where);
    ({ chats } = moved);
    return moved.rewritten > 0 ? moved.next : undefined;
  });
  return chats;
}
