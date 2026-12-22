import { type LayoutMarks } from "../../layout-marks";
import { rowTable } from "../crossing";

/**
 * The workspace's layout marks, which main keeps in `workspace.json`,
 * written as each step of the layout migration finishes.
 */
export interface LayoutMarksService {
  /**
   * Keeps the marks `change` names in the `workspace.json` of the workspace
   * at `rootDir`, the one the migration was given, answering once they are
   * kept.
   */
  write(rootDir: string, change: LayoutMarks): Promise<void>;
}

/** How each of the layout marks service's functions crosses. */
export const layoutMarksRows = rowTable<LayoutMarksService>()({
  write: "call",
});
