import { type MainServices } from "@instrument-org/workspace/electron";

import { copierService } from "./copier";
import { hostSetupService } from "./host-setup";
import { layoutMarksService } from "./layout-marks";
import { logsService } from "./logs";
import { processesService } from "./processes";
import { schedulesService } from "./schedules";
import { shellService } from "./shell";

/**
 * What main serves the workspace beyond its config, one service per file,
 * the same whether the workspace runs here or in its host process.
 */
export function mainServices(): MainServices {
  return {
    copier: copierService(),
    hostSetup: hostSetupService(),
    layoutMarks: layoutMarksService(),
    logs: logsService(),
    processes: processesService(),
    schedules: schedulesService(),
    shell: shellService(),
  };
}
