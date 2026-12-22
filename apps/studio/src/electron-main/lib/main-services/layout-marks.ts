import { type LayoutMarksService } from "@instrument-org/workspace/electron";

import { getWorkspaceFolder } from "../get-workspace-folder";
import { workspaceLayoutMarks } from "../workspaces";

/**
 * Main's side of the workspace's layout marks: each one the layout
 * migration writes as its step finishes, kept in the running workspace's
 * `workspace.json` (`workspaceLayoutMarks`).
 */
export function layoutMarksService(): LayoutMarksService {
  return {
    write: (change) => {
      workspaceLayoutMarks(getWorkspaceFolder()).write(change);
      return Promise.resolve();
    },
  };
}
