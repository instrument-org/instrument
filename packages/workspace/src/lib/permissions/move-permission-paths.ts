import path from "node:path";

import { ChatIdSchema } from "../../schemas/chat-id";
import { hostPathWithin, realHostPath } from "../host-path";
import { updateJsonRecord } from "../json-record-file";
import { recordChanged } from "../record-changes";
import {
  movedTo,
  type PathMove,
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
  const chats = await writePermissionPaths(permissionsFile(), (hostPath) => {
    let at = hostPath;
    for (const { from, to } of moves) {
      // By where both really are too: a rule named through a link
      // (`/tmp/a` for `/private/tmp/a`) holds the same folder.
      const within =
        hostPathWithin(from, at) ??
        hostPathWithin(realHostPath(from), realHostPath(at));
      if (within !== null) {
        // The folder itself with no slash after it, as a rule or grant is
        // looked up by its exact path.
        at = path.join(to, within === "/" ? "." : `.${within}`);
      }
    }
    return at;
  });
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
 * read what a rule left on its old name would open. The note stays for the
 * next launch, whose `rewriteStoredPaths` writes every other store too.
 */
export async function followMovesAhead(machineDir: string): Promise<void> {
  const problems: string[] = [];
  const moves = readMovesAhead(machineDir, problems);
  if (moves.length > 0) {
    await writePermissionPaths(permissionsFileIn(machineDir), (hostPath) =>
      movedTo(hostPath, moves),
    ).catch((error: unknown) => {
      problems.push(`left the permissions as they are (${String(error)})`);
    });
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
