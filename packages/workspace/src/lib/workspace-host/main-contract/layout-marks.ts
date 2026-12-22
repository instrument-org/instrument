import { type LayoutMarks } from "../../layout-marks";
import { rowTable } from "./rows";

/**
 * The workspace's layout marks, which main keeps in `workspace.json`,
 * written as each step of the layout migration finishes (L1-layout-marks).
 */
export interface LayoutMarksService {
  /** Writes the marks `change` names. */
  write(change: LayoutMarks): Promise<void>;
}

/** How each of the layout marks service's functions crosses (L1-layout-marks). */
export const layoutMarksRows = rowTable<LayoutMarksService>()({
  write: "call",
});
