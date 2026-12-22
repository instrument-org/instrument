import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { notServedYet } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** Exceptions and the platform's refusals: the rows main serves the host, by their place in the config (S9-telemetry-logs). */
export const telemetryRows = rowTable<WorkspaceConfig>()({});

/** Exceptions and the platform's refusals, as the host reaches them through main (S9-telemetry-logs). */
export function telemetryFromMain(
  _main: FromMain,
): Pick<WorkspaceInput, "captureException" | "reportPlatformRefusal"> {
  return {
    captureException: notServedYet("captureException"),
    reportPlatformRefusal: notServedYet("reportPlatformRefusal"),
  };
}
