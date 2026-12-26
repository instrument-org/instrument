import ms from "ms";
import fs from "node:fs/promises";

import { type AbsolutePath } from "../schemas/paths";
import { type WorkspaceConfig } from "../types";
import { pathExists } from "./path-exists";

/**
 * Waits between tries at deleting a folder or moving it to the trash. On
 * Windows neither works while anything has a file in it open, and what had
 * one (a command just ended, the indexer, a virus scan) lets go within
 * moments.
 */
const RETRY_DELAYS_MS = [ms("500 milliseconds"), ms("1.5 seconds")];

/**
 * Moves a folder to the trash, trying again while something lets go of it.
 * Answers the Trash's id for putting it back, or null when it can't come
 * back from there.
 */
export async function toTrash(
  workspaceConfig: WorkspaceConfig,
  item: AbsolutePath,
): Promise<null | string> {
  const { trashItem, trashItemUndoably } = workspaceConfig;
  let back: null | string = null;
  await whileLetGo(item, async () => {
    if (trashItemUndoably) {
      back = await trashItemUndoably(item);
    } else {
      await trashItem(item);
    }
  });
  return back;
}

/** Moves a folder to the trash with no way back in the app, trying again while something lets go of it. */
export async function toTrashForGood(
  { trashItem }: Pick<WorkspaceConfig, "trashItem">,
  item: AbsolutePath,
): Promise<void> {
  await whileLetGo(item, () => trashItem(item));
}

/**
 * Deletes a folder, trying again while something lets go of it. Node's own
 * `maxRetries` is not used: on Windows it keeps retrying a file another
 * program holds open for as long as that program does, which left a delete
 * waiting on a dev server that never lets go.
 */
export async function rmrf(path: AbsolutePath): Promise<void> {
  await whileLetGo(path, () =>
    fs.rm(path, { force: true, maxRetries: 0, recursive: true }),
  );
}

/**
 * Runs `act` on `item`, again after each of {@link RETRY_DELAYS_MS} while it
 * fails and the item is still there, and throws the last failure.
 */
export async function whileLetGo(
  item: AbsolutePath,
  act: () => Promise<void>,
): Promise<void> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      await act();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!(await pathExists(item))) {
        return;
      }
    }
  }
  await act();
}
