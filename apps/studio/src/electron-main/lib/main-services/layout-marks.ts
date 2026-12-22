import {
  type LayoutMarksService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of the workspace's layout marks in workspace.json (L1-layout-marks). */
export function layoutMarksService(): LayoutMarksService {
  return {
    write: notServedYet("layoutMarks.write"),
  };
}
