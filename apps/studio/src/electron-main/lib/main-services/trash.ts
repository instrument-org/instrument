import { type TrashService } from "@instrument-org/workspace/workspace-host-protocol";
import { shell } from "electron";

import {
  putBackJournaled,
  trashJournaled,
} from "@/electron-main/lib/trash-journaled";

/** Moving things to the Trash, and putting them back. */
export function trashService(): Required<TrashService> {
  return {
    // oxlint-disable-next-line no-restricted-properties -- only chat records and work folders, which are in folders nothing syncs
    trashItem: (pathToTrash) => shell.trashItem(pathToTrash),
    trashItemUndoably: (at) => trashJournaled(at, { onlyById: true }),
    putBackFromTrash: putBackJournaled,
  };
}
