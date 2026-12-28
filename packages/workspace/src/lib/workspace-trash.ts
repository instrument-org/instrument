import type { AbsolutePath } from "../schemas/paths";

/** The Trash the workspace moves things to, and puts them back from. */
export interface WorkspaceTrash {
  /**
   * Moves a thing to the Trash, answering the id `putBack` takes, or null
   * when it can't come back.
   */
  move: (path: AbsolutePath) => Promise<null | string>;
  /** Puts back what `move` moved, by its id; throws with why it can't. */
  putBack: (id: string) => Promise<void>;
}
