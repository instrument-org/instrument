import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { captureFor } from "@/electron-main/lib/capture-server-exception";
import { recordPlatformRefusal } from "@/electron-main/lib/platform-refusals";
import { reportUnseenError } from "@/electron-main/lib/report-unseen-error";

/** Where the workspace reports its errors and the platform's refusals. */
export function telemetryInput(): Pick<
  WorkspaceInput,
  "captureException" | "reportPlatformRefusal" | "reportUnseenError"
> {
  return {
    captureException: captureFor("workspace"),
    reportPlatformRefusal: recordPlatformRefusal,
    reportUnseenError: (error, surface, context) => {
      void reportUnseenError(
        error instanceof Error ? error : new Error(String(error)),
        surface,
        context,
      );
    },
  };
}
