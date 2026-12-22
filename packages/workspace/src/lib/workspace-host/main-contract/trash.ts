import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "../crossing";

/** The Trash: the rows main serves the host, by their place in the config. */
export const trashRows = rowTable<WorkspaceConfig>()({
  putBackFromTrash: "call",
  trashItem: "call",
  trashItemUndoably: "call",
});

/**
 * The Trash, as the host reaches it through main: each call over the link,
 * where main has it.
 */
export function trashFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  "putBackFromTrash" | "trashItem" | "trashItemUndoably"
> {
  const rows = rowsFromMain<WorkspaceConfig, typeof trashRows>(
    trashRows,
    main.config,
    main.say,
  );
  const { has } = main.state.current().files;
  return {
    ...(has.putBackFromTrash && { putBackFromTrash: rows.putBackFromTrash }),
    trashItem: rows.trashItem,
    ...(has.trashItemUndoably && { trashItemUndoably: rows.trashItemUndoably }),
  };
}
