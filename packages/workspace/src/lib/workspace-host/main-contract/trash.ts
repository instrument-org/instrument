import { type WorkspaceInput } from "../../../machines/workspace";
import { type FromMain } from "./from-main";

/**
 * The Trash, as the host reaches it through main: each call through main's
 * service, where main has it.
 */
export function trashFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  "putBackFromTrash" | "trashItem" | "trashItemUndoably"
> {
  const rows = main.client.trash;
  const { has } = main.state.current().files;
  return {
    ...(has.putBackFromTrash && { putBackFromTrash: rows.putBackFromTrash }),
    trashItem: rows.trashItem,
    ...(has.trashItemUndoably && { trashItemUndoably: rows.trashItemUndoably }),
  };
}
