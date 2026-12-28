import { type TelemetryService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  captureFor,
  captureServerException,
} from "@/electron-main/lib/capture-server-exception";
import { reportUnseenError } from "@/electron-main/lib/report-unseen-error";

/** Where the workspace reports its errors. */
export function telemetryService(): Required<TelemetryService> {
  return {
    captureException: captureFor("workspace"),
    reportUnseenError: (error, about) => {
      reportUnseenError(
        error instanceof Error ? error : new Error(String(error)),
        about,
      ).catch(captureServerException);
    },
  };
}
