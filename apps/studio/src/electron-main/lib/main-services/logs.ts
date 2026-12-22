import { type LogsService } from "@instrument-org/workspace/workspace-host-protocol";

import { createScopedLogger } from "@/electron-main/lib/electron-logger";

/** Main's own lines about the workspace's host process, and the host's own. */
const hostLog = createScopedLogger("workspaceHost");

/** Main's side of main's log, where the host's lines go: under the host's scope, at each line's level. */
export function logsService(): LogsService {
  return {
    write: (lines) => {
      for (const { level, line } of lines) {
        hostLog[level](line);
      }
    },
  };
}
