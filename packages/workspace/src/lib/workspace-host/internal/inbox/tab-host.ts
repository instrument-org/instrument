import { type BrowserTargetId } from "../../../../types";
import { sendTabGuest } from "../../../open-tab-guest";
import { report } from "../../../reporter";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of the windows and tabs it keeps. */
export const tabHostInbox = {
  /**
   * Main made the guest of a window tab in its own browser and it attached
   * (`createTabGuestTarget`): the host's part of opening it, `sendTabGuest`.
   * It registers the guest and notes a page on its way before the batch is
   * applied, so an answer main gave after posting this (the `createTarget`
   * of an agent bringing the tab back, the target list a window's restore
   * reads) finds both; the page loads after, holding up no later message.
   */
  openTabGuest: (
    {
      restoreUrl,
      targetId,
      url,
    }: { restoreUrl?: string; targetId: BrowserTargetId; url?: string },
    { workspaceConfig, workspaceRef },
  ) => {
    const { browser } = workspaceConfig;
    sendTabGuest(
      {
        ...(restoreUrl === undefined ? {} : { restoreUrl }),
        targetId,
        ...(url === undefined ? {} : { url }),
      },
      {
        browser,
        captureException: report,
        register: (target) => {
          workspaceRef.send({
            type: "registerBrowserTarget",
            value: { targetId: target },
          });
        },
      },
    ).catch(report);
  },
  /**
   * The guests main's browser has up as this run starts, spares aside:
   * registered with the window browser machine as `openTabGuest` registers
   * one, so a page a run that ended had registered still sleeps, is
   * discarded and is closed for memory in this one. Registering one twice,
   * or one already gone, does nothing.
   */
  registerTabGuests: (
    { targetIds }: { targetIds: BrowserTargetId[] },
    { workspaceRef },
  ) => {
    for (const targetId of targetIds) {
      workspaceRef.send({ type: "registerBrowserTarget", value: { targetId } });
    }
  },
} satisfies InboxHandlers;
