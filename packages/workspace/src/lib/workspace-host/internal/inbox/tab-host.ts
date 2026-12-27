import { type BrowserTargetId } from "../../../../types";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the windows and tabs it keeps. */
export const tabHostInbox = {
  /**
   * Guests main's browser has up, registered with the window browser machine
   * so each page sleeps, is discarded and is closed for memory: every one but
   * the spares as this run starts, and each window tab's as it attaches.
   * Registering one twice, or one already gone, does nothing.
   */
  registerTabGuests: (
    { targetIds }: { targetIds: BrowserTargetId[] },
    { workspaceRef },
  ) => {
    for (const targetId of targetIds) {
      workspaceRef.registerBrowserTarget(targetId);
    }
  },
} satisfies InboxHandlers;
