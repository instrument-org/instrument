import { type TelemetryService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  captureFor,
  captureServerException,
} from "@/electron-main/lib/capture-server-exception";
import { recordPlatformRefusal } from "@/electron-main/lib/platform-refusals";
import { reportUnseenError } from "@/electron-main/lib/report-unseen-error";

/** Where the workspace reports its errors and the platform's refusals. */
export function telemetryService(): TelemetryService {
  return {
    captureException: captureFor("workspace"),
    reportPlatformRefusal: recordPlatformRefusal,
    reportUnseenError: (error, about) => {
      reportUnseenError(
        error instanceof Error ? error : new Error(String(error)),
        about,
      ).catch(captureServerException);
    },
  };
}
