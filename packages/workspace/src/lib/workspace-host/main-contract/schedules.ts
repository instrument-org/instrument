import { rowTable } from "./rows";

/** What the workspace's scheduler asks of main, which keeps the power state. */
export interface SchedulesService {
  /** Whether the computer woke only for a moment, with its screen off. */
  isDarkWake(): Promise<boolean>;
}

/** How each of the schedules service's functions crosses. */
export const schedulesRows = rowTable<SchedulesService>()({
  isDarkWake: "call",
});
