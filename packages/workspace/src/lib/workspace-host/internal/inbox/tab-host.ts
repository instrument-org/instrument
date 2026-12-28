import { type BrowserTargetId } from "../../../../types";
import { keepBrowserAgentActivity } from "../../../browser-agent-activity";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the windows and tabs it keeps. */
export const tabHostInbox = {
  /**
   * Guests main's browser has up, registered with the window browser machine
   * so each page sleeps, is discarded and is closed for memory: every one but
   * the spares as this run starts, and each window tab's as it attaches.
   * Registering one twice, or one already gone, does nothing. A guest an
   * agent worked in stands from then (`agentAt`), so one it left a moment
   * ago is not put to sleep for the process it worked in having ended.
   */
  registerTabGuests: (
    {
      agentAt,
      targetIds,
    }: {
      agentAt?: Map<BrowserTargetId, number>;
      targetIds: BrowserTargetId[];
    },
    { services },
  ) => {
    for (const [targetId, at] of agentAt ?? []) {
      keepBrowserAgentActivity(targetId, at);
    }
    for (const targetId of targetIds) {
      services.workspace.registerBrowserTarget(targetId);
    }
  },
} satisfies InboxHandlers;
