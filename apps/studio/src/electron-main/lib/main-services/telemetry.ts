import { type TelemetryService } from "@instrument-org/workspace/workspace-host-protocol";

import { captureFor } from "@/electron-main/lib/capture-server-exception";
import { recordPlatformRefusal } from "@/electron-main/lib/platform-refusals";

/** Where the workspace reports its errors and the platform's refusals. */
export function telemetryService(): TelemetryService {
  return {
    captureException: captureFor("workspace"),
    reportPlatformRefusal: recordPlatformRefusal,
  };
}
