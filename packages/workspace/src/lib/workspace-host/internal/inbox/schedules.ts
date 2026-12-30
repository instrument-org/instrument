import { wakeScheduler } from "../../../schedule/run-schedules";
import { type InboxHandlers } from "./handlers";

/** What main tells the workspace's scheduler. */
export const schedulesInbox = {
  /** The computer woke from sleep (`powerMonitor`'s `resume`): every schedule is looked at at once. */
  scheduledChatsResume: (_message: object) => {
    wakeScheduler();
  },
} satisfies InboxHandlers;
