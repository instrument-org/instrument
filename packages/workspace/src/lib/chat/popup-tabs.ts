import {
  type AgentSession,
  type BrowserConfig,
  type BrowserTargetId,
  parseBrowserTargetId,
} from "../../types";
import { report } from "../reporter";
import { type TabHost } from "../tab-host";
import { actsIn, notePageOpener, owePopup, tabOfPage } from "../tab-activity";
import { noteOpenedTab } from "./chat-tabs";
import { startPageClock } from "./open-tabless-page";
import { closeTabsOverCap } from "./tab-cap";
import { type Workspace } from "../workspace";

/**
 * A page an agent drives asked for a window of its own (`window.open`), which
 * the app opens as a tab of the chat behind whatever is up, under `tabId`,
 * or, for a page with no tab in a chat with none, keeps with no tab either
 * (`noTab`). It is the work of the session that last acted in the tab whose
 * page opened it, or, where none has yet, of the one that page was opened
 * for (`by`): kept at once as a tab that session opened, so it closes and
 * counts toward the chat's cap as any other, and named in that session's
 * next result. A page that is no session's is the person's, and so is what
 * it opens.
 */
export function notePageOpenedTab({
  browser,
  by,
  from,
  noTab = false,
  tabHost,
  tabId,
  url,
  workspace,
}: {
  browser: Pick<BrowserConfig, "getTargetAddress" | "listTargets">;
  by?: AgentSession;
  from: BrowserTargetId;
  noTab?: boolean;
  tabHost: Pick<TabHost, "tablessPages" | "tabs">;
  tabId: string;
  url: string;
  workspace: Workspace;
}): void {
  const fromTab = tabOfPage(from);
  const opener = actsIn(fromTab)[0] ?? by;
  const targetId = parseBrowserTargetId(tabId);
  if (opener === undefined || targetId === null) {
    return;
  }
  owePopup(opener.sessionId, { from: fromTab, tabId, url });
  notePageOpener(tabId, {
    chatId: opener.chatId,
    sessionId: opener.sessionId,
  });
  if (noTab) {
    startPageClock(workspace, targetId);
  }
  void noteOpenedTab(opener.chatId, targetId, opener.sessionId)
    .then(() => closeTabsOverCap({ browser, chatId: opener.chatId, tabHost }))
    .catch(report);
}
