import { ChatIdSchema } from "../../schemas/chat-id";
import { rewriteProjectFolderPathsSync } from "../chat/project-folders-file";
import { updateJsonRecord } from "../json-record-file";
import { rewriteMovedOutputsSync } from "../moved-outputs";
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
 * The moves noted (`noteMovesAhead`) by main for Files, or by the host for a
 * project's folder, that no run of the host finished, written as a run starts into every file of the host's that names a
 * path: Settings › Permissions first, before a chat can read what a rule left
 * on its old name would open, then the projects' folders and the handed-over
 * files. Main's own stores follow a move as it is made (`followMove`).
 * Once all are written the moves are taken off the note, so a rule given
 * since to a folder with an old name stays on that folder.
 */
export async function followMovesAhead(machineDir: string): Promise<void> {
  const problems: string[] = [];
  const moves = readMovesAhead(machineDir, problems);
  if (moves.length > 0) {
    const where = (hostPath: string) => permissionPathAfter(hostPath, moves);
    try {
      await writePermissionPaths(permissionsFileIn(machineDir), where);
      rewriteProjectFolderPathsSync(machineDir, where);
      rewriteMovedOutputsSync(machineDir, where);
      problems.push(...forgetMovesAhead(machineDir, moves));
    } catch (error) {
      problems.push(`left for the next run (${String(error)})`);
    }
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
