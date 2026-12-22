import { type BrowserTargetId } from "../../../../types";
import { notServedYet } from "../../not-served-yet";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the windows and tabs it keeps. */
export const tabHostInbox = {
  /**
   * Main made the target of a tab guest in its own browser: the host's part
   * of opening it (G1-tab-guest).
   */
  openTabGuest: (_message: { targetId: BrowserTargetId }) => {
    notServedYet("inbox.openTabGuest")();
  },
} satisfies InboxHandlers;
