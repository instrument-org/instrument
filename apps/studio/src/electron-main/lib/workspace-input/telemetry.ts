import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { captureFor } from "@/electron-main/lib/capture-server-exception";
import { recordPlatformRefusal } from "@/electron-main/lib/platform-refusals";

/** Where the workspace reports its errors and the platform's refusals. */
export function telemetryInput(): Pick<
  WorkspaceInput,
  "captureException" | "reportPlatformRefusal"
> {
  return {
    captureException: captureFor("workspace"),
    reportPlatformRefusal: recordPlatformRefusal,
  };
}
