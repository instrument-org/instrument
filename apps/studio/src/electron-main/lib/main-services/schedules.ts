import {
  type SchedulesService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of what the scheduler asks of main (SC-scheduler). */
export function schedulesService(): SchedulesService {
  return {
    isDarkWake: notServedYet("schedules.isDarkWake"),
  };
}
