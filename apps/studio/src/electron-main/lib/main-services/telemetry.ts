import { isStorageFullError } from "@instrument-org/workspace/disk-space";
import { type TelemetryService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  captureFor,
  captureServerException,
} from "@/electron-main/lib/capture-server-exception";
import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { checkDisks } from "@/electron-main/lib/notices";
import { reportUnseenError } from "@/electron-main/lib/report-unseen-error";

/**
 * Where the workspace reports its errors. One from a reply that found no
 * room to save also brings up the notice that the disk is full: a chat's
 * records are saved in the workspace's machine folder.
 */
export function telemetryService(): Required<TelemetryService> {
  const capture = captureFor("workspace");
  return {
    captureException: (error, context) => {
      capture(error, context);
      if (context?.area === "llm-request" && isStorageFullError(error)) {
        void checkDisks({ saveFailedIn: workspaceMachineDir() });
      }
    },
    reportUnseenError: (error, about) => {
      reportUnseenError(
        error instanceof Error ? error : new Error(String(error)),
        about,
      ).catch(captureServerException);
    },
  };
}
