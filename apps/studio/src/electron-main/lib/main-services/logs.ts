import { type LogsService } from "@instrument-org/workspace/workspace-host-protocol";

import { createScopedLogger } from "@/electron-main/lib/electron-logger";

/**
 * The host's own lines, under a scope of their own so a reader can split
 * them from main's: what it logs, and what it writes to stderr
 * (`workspace-host.ts`). Main's lines about the host are under none.
 */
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
