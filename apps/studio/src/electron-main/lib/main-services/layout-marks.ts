import { type LayoutMarksService } from "@instrument-org/workspace/workspace-host-protocol";

import { workspaceLayoutMarks } from "@instrument-org/workspace/launch";

/**
 * Main's side of the workspace's layout marks: each one the layout
 * migration writes as its step finishes, kept in the `workspace.json` of the
 * workspace the migration was given (`workspaceLayoutMarks`).
 */
export function layoutMarksService(): LayoutMarksService {
  return {
    write: (rootDir, change) =>
      Promise.resolve(workspaceLayoutMarks(rootDir).write(change)),
  };
}
