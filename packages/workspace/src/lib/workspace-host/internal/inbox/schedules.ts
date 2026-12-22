import { notServedYet } from "../../not-served-yet";
import { type InboxHandlers } from "./handlers";

/** What main tells the host's scheduler (SC-scheduler). */
export const schedulesInbox = {
  /** The computer woke from sleep (`powerMonitor`'s `resume`). */
  scheduledChatsResume: (_message: object) => {
    notServedYet("inbox.scheduledChatsResume")();
  },
} satisfies InboxHandlers;
