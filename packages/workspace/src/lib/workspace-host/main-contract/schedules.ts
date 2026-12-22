import { rowTable } from "./rows";

/** What the scheduler asks of main, which keeps the power state (SC-scheduler). */
export interface SchedulesService {
  /** Whether the computer woke only for a moment, with its screen off. */
  isDarkWake(): Promise<boolean>;
}

/** How each of the schedules service's functions crosses (SC-scheduler). */
export const schedulesRows = rowTable<SchedulesService>()({
  isDarkWake: "call",
});
