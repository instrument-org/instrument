import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import {
  hostClient,
  isWorkspaceNotStarted,
} from "@/electron-main/lib/workspace-host-client";
import {
  forgetMovesAhead,
  noteMovesAhead,
  type PathMove,
} from "@instrument-org/workspace/launch";
import ms from "ms";

import { logger } from "./electron-logger";

/**
 * How long a rename or a move in Files waits for the workspace's host to
 * write the permissions where it went. A host that answers takes
 * milliseconds; one held longer runs no chat's command either, and has the
 * call ahead of any it is asked after.
 */
export const PERMISSIONS_WAIT_MS = ms("5 seconds");

/**
 * Settings › Permissions, carried along with what the person just renamed or
 * moved in Files: a folder marked Not allowed is closed at the path its rule
 * names and nowhere else, so this settles once the host has written the rules
 * and the chats' grants where they are now, and the projects' folders with
 * them (`followMoves`). Never fails.
 *
 * The moves are noted on this computer first, and taken off once the host has
 * answered. Where it never does, its next run follows the note as it starts
 * and takes them off (`followMovesAhead`), or else the next launch does
 * (`rewriteStoredPaths`).
 */
export async function followInPermissions(
  moves: readonly PathMove[],
): Promise<void> {
  if (moves.length === 0) {
    return;
  }
  const machineDir = workspaceMachineDir();
  for (const problem of noteMovesAhead(machineDir, moves)) {
    logger.error(`Permissions of what moved: ${problem}`);
  }
  const followed = askHost(moves).then(
    () => {
      for (const problem of forgetMovesAhead(machineDir, moves)) {
        logger.warn(`Permissions of what moved: ${problem}`);
      }
    },
    (error: unknown) => {
      logger.error(
        "Could not write the permissions where a folder went; the next start of the workspace does",
        error,
      );
      if (!isWorkspaceNotStarted(error)) {
        captureServerException(error);
      }
    },
  );
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    followed,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PERMISSIONS_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

async function askHost(moves: readonly PathMove[]) {
  await hostClient().internal.settings.followMoves({
    moves: [...moves],
  });
}
