import { AbsolutePathSchema } from "@instrument-org/workspace/schemas";
import ms from "ms";

import { createScopedLogger } from "./electron-logger";
import { hostClientNow, isWorkspaceNotStarted } from "./workspace-host-client";

const log = createScopedLogger("host-watches");

/** How long a host slow to answer may hold up the move, which is tried either way. */
const LONGEST_WAIT_MS = ms("3 seconds");

/**
 * Runs `act`, which renames, moves or trashes `folder` for Files, with the
 * host's watches in it closed until it is over. Windows refuses to move a
 * folder while a folder inside it is watched, as each one listed in Files
 * is; elsewhere this only runs `act`. A host that can't be asked leaves the
 * move to say why it failed.
 *
 * Not for code that serves the host (`host-loops.ts`), which closes its own
 * before it asks main for a move.
 */
export async function withHostWatchesClosed<T>(
  folder: string,
  act: () => Promise<T>,
): Promise<T> {
  if (process.platform !== "win32") {
    return act();
  }
  const over = new AbortController();
  try {
    await Promise.race([
      closeHostWatches(folder, over.signal),
      new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS)),
    ]);
    return await act();
  } finally {
    over.abort();
  }
}

/** Resolves once the host's watches in `folder` are closed, or it can't be asked; they may open again once `signal` aborts. */
async function closeHostWatches(
  folder: string,
  signal: AbortSignal,
): Promise<void> {
  try {
    const closed = await hostClientNow().internal.files.keepWatchesClosed(
      { folder: AbsolutePathSchema.parse(folder) },
      { signal },
    );
    await closed.next();
  } catch (error) {
    if (!signal.aborted && !isWorkspaceNotStarted(error)) {
      log.warn("The host's folder watches may still be open:", error);
    }
  }
}
