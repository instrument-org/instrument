import { type WorkspaceInput } from "@instrument-org/workspace/electron";
import { shell } from "electron";

import {
  putBackJournaled,
  trashJournaled,
} from "@/electron-main/lib/trash-journaled";

/** Moving things to the Trash, and putting them back. */
export function trashInput(): Pick<
  WorkspaceInput,
  "putBackFromTrash" | "trashItem" | "trashItemUndoably"
> {
  return {
    // oxlint-disable-next-line no-restricted-properties -- only chat records and work folders, which are in folders nothing syncs
    trashItem: (pathToTrash) => shell.trashItem(pathToTrash),
    trashItemUndoably: (at) => trashJournaled(at, { onlyById: true }),
    putBackFromTrash: putBackJournaled,
  };
}
