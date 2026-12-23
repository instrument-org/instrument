import {
  type MainServices,
  type StartValues,
} from "@instrument-org/workspace/workspace-host-protocol";

import { appCredentialsService } from "./app-credentials";
import { browserService } from "./browser";
import { copierService } from "./copier";
import { draftsService } from "./drafts";
import { filesService } from "./files";
import { hostedService } from "./hosted";
import { hostSetupService } from "./host-setup";
import { layoutMarksService } from "./layout-marks";
import { logsService } from "./logs";
import { modelsService } from "./models";
import { personDataService } from "./person-data";
import { preferencesService } from "./preferences";
import { printingService } from "./printing";
import { processesService } from "./processes";
import { shellService } from "./shell";
import { tabHostService } from "./tab-host";
import { telemetryService } from "./telemetry";
import { trashService } from "./trash";

/**
 * What main serves the workspace's host process, one service per file, for
 * the run of the host whose link `closed` ends: what the link left on the
 * browser's pages and the hosted limiter's leases it held go with it.
 */
export function mainServices({
  closed,
  startValues,
}: {
  closed: AbortSignal;
  /** The workspace's start values, as main reads them where it runs. */
  startValues: () => StartValues;
}): MainServices {
  return {
    appCredentials: appCredentialsService(),
    browser: browserService(closed),
    copier: copierService(),
    drafts: draftsService(),
    files: filesService(),
    hosted: hostedService(closed),
    hostSetup: hostSetupService({ startValues }),
    layoutMarks: layoutMarksService(),
    logs: logsService(),
    models: modelsService(),
    personData: personDataService(),
    preferences: preferencesService(),
    printing: printingService(),
    processes: processesService(),
    shell: shellService(),
    tabHost: tabHostService(),
    telemetry: telemetryService(),
    trash: trashService(),
  };
}
