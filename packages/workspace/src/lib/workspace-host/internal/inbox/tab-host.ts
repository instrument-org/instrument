import { type BrowserTargetId } from "../../../../types";
import { sendTabGuest } from "../../../open-tab-guest";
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
    const { browser, captureException } = workspaceConfig;
    sendTabGuest(
      {
        ...(restoreUrl === undefined ? {} : { restoreUrl }),
        targetId,
        ...(url === undefined ? {} : { url }),
      },
      {
        browser,
        captureException,
        register: (target) => {
          workspaceRef.send({
            type: "registerBrowserTarget",
            value: { targetId: target },
          });
        },
      },
    ).catch(captureException);
  },
} satisfies InboxHandlers;
