import { StoreId } from "../../schemas/store-id";
import { type BrowserTargetId, parseBrowserTargetId } from "../../types";
import { actsIn, owePopup, tabOfPage } from "../tab-activity";
import { noteOpenedTab } from "./chat-tabs";
import { keepTablessPage } from "./open-tabless-page";
import { closeTabsOverCap } from "./tab-cap";
import { report } from "../reporter";
import { getWorkspaceConfig } from "../workspace-config";
import { tablessPageNamed } from "./window-tab";

/**
 * A page an agent drives asked for a window of its own (`window.open`), which
 * the app opens as a tab of the chat behind whatever is up, under `tabId`.
 * It is the work of the session that last acted in the tab whose page opened it:
 * kept at once as a tab that session opened, so it closes and counts toward
 * the chat's cap as any other, and named in that session's next result. A
 * page no session has acted in is the person's, and so is what it opens.
 *
 * The window gives a popup from a page with no tab its place behind the
 * chat's tab; where the chat has none, the popup is kept with no tab, as the
 * page that opened it is.
 */
export function notePageOpenedTab(
  from: BrowserTargetId,
  { tabId, url }: { tabId: string; url: string },
): void {
  const fromTab = tabOfPage(from);
  const [opener] = actsIn(fromTab);
  const targetId = parseBrowserTargetId(tabId);
  if (!opener || targetId === null) {
    return;
  }
  owePopup(opener.sessionId, { from: fromTab, tabId, url });
  const { chatTabOf } = getWorkspaceConfig();
  const opened = StoreId.TabSchema.safeParse(tabId);
  if (
    opened.success &&
    tablessPageNamed(fromTab) !== undefined &&
    chatTabOf?.(opener.chatId) === undefined
  ) {
    keepTablessPage({
      chatId: opener.chatId,
      tabId: opened.data,
      targetId,
      url,
    });
  }
  void noteOpenedTab(opener.chatId, targetId, opener.sessionId)
    .then(() => closeTabsOverCap(opener.chatId))
    .catch(report);
}
