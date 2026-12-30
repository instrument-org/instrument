import { moveProjectFolders } from "./chat/projects";
import { rewriteMovedOutputsSync } from "./moved-outputs";
import {
  movePermissionPaths,
  writePermissionPaths,
} from "./permissions/move-permission-paths";
import { permissionsFileIn } from "./permissions/permissions-file";
import { report } from "./reporter";
import {
  forgetMovesAhead,
  markPermissionsFollowed,
  type PathMove,
  pathAfterMoves,
  permissionPathAfter,
  readMovesAhead,
} from "./rewrite-stored-paths";

/**
 * Writes where files and folders main just moved in Files are now: Settings ›
 * Permissions first (`movePermissionPaths`), whose failure is the caller's to
 * hear, then the projects' folders (`moveProjectFolders`). A project that
 * can't follow, as while another computer's changes are still arriving, says
 * its folder is not found, with Locate…, so its failure is only reported.
 */
export async function followMoves(moves: readonly PathMove[]): Promise<void> {
  await movePermissionPaths(moves);
  await moveProjectFolders((hostPath) => pathAfterMoves(hostPath, moves)).catch(
    report,
  );
}

/**
 * The moves noted (`noteMovesAhead`) by main for Files, or by the host for a
 * project's folder, that no run of the host finished, written as a run starts
 * into everything of the host's that names a path: Settings › Permissions
 * first, before a chat can read what a rule left on its old name would open,
 * then the projects' folders and the handed-over files. Main's own stores
 * follow a move as it is made (`followMove`). Once all are written the moves
 * are taken off the note, and a move the rules alone have followed is marked
 * so, so a rule given since to a folder with an old name stays on that folder.
 */
export async function followMovesAhead(machineDir: string): Promise<void> {
  const problems: string[] = [];
  const moves = readMovesAhead(machineDir, problems);
  if (moves.length > 0) {
    const where = (hostPath: string) => permissionPathAfter(hostPath, moves);
    const forRules = moves.filter((move) => !move.permissionsFollowed);
    try {
      if (forRules.length > 0) {
        await writePermissionPaths(permissionsFileIn(machineDir), (hostPath) =>
          permissionPathAfter(hostPath, forRules),
        );
        markPermissionsFollowed(machineDir, forRules);
      }
      await moveProjectFolders(where);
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
