import type { AbsolutePath } from "../schemas/paths";

/** The Trash the workspace moves things to, and puts them back from. */
export interface WorkspaceTrash {
  trashItem: (path: AbsolutePath) => Promise<void>;
  /**
   * Moves a thing to the Trash where Undo can put it back, answering the id
   * `putBackFromTrash` takes, or null when it can't come back. Absent,
   * things go by `trashItem`, with no way back.
   */
  trashItemUndoably?: (path: AbsolutePath) => Promise<null | string>;
  /** Puts back what `trashItemUndoably` moved, by its id; throws with why it can't. */
  putBackFromTrash?: (id: string) => Promise<void>;
}
