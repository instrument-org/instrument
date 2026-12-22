import {
  readDarkWake,
  type SchedulesService,
} from "@instrument-org/workspace/electron";

/** Main's side of what the workspace's scheduler asks of main. */
export function schedulesService(): SchedulesService {
  return {
    isDarkWake: async () => (await readDarkWake()) === true,
  };
}
