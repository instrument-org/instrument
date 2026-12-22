import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The Trash: the rows main serves the host, by their place in the config (S7-files-trash). */
export const trashRows = rowTable<WorkspaceConfig>()({});

/** The Trash, as the host reaches them through main (S7-files-trash). */
export function trashFromMain(
  _main: FromMain,
): Pick<
  WorkspaceInput,
  "putBackFromTrash" | "trashItem" | "trashItemUndoably"
> {
  return {
    putBackFromTrash: notServedYet("putBackFromTrash"),
    trashItem: notServedYet("trashItem"),
    trashItemUndoably: notServedYet("trashItemUndoably"),
  };
}
