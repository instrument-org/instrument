import {
  createMainFrameLoadGate,
  hasLoaderId,
  NAVIGATE_HOLD_CAP_MS,
} from "../../logic/server/routes/cdp-bridge";
import { type ChatId } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import {
  type BrowserTargetId,
  browserTargetOf,
  type WorkspaceConfig,
} from "../../types";
import { noteBrowserAgentActivity } from "../browser-agent-activity";
import { watchBrowserEvents } from "../browser-events";
import { getBrowserSessionDir } from "../chat-dir-utils";
import { forgetTab, noteTabCommand } from "../tab-activity";
import { getWorkspaceRef } from "../workspace-ref";
import { getWorkspaceConfig } from "../workspace-config";
import { report } from "../reporter";
import { noteOpenedTab } from "./chat-tabs";
import { chatDownloadsFolder } from "./page-downloads";
import { closeTabsOverCap } from "./tab-cap";

/**
 * Opens a page at `url` for a session's own work with no tab in the window
 * (`WorkspaceConfig.tablessPages`), its guest made out of sight in the
 * chat's window (`windowForChat`), and keeps it as a tab the session opened
 * (`keepOpenedPage`). Answers the
 * page, by the id agents name it by, once it has loaded, or why it did not
 * open: a page left blank would answer every later command with an empty
 * page the agent takes for the one it asked for, so it is closed. The page
 * is the session's, and made with the chat's downloads folder, before it
 * loads, since an address can be a download.
 */
export async function openTablessPage({
  chatId,
  sessionId,
  url,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
  url: string;
}): Promise<string | { tabId: StoreId.Tab; targetId: BrowserTargetId }> {
  const { browser, windowForChat } = getWorkspaceConfig();
  const tabId = StoreId.newTabId();
  const targetId = browserTargetOf(tabId);
  const host = windowForChat?.(chatId);
  noteTabCommand({ tabId, targetId }, { chatId, sessionId });
  const made = await browser
    .createTarget(
      targetId,
      getBrowserSessionDir(),
      host === undefined ? undefined : { webContentsId: host },
      undefined,
      chatDownloadsFolder(chatId),
    )
    .then(() => true)
    .catch(() => false);
  if (!made) {
    forgetTab(tabId);
    return "The browser did not open a page. Try again.";
  }
  const refused = await loadInNewTab(browser, targetId, url);
  if (refused !== undefined) {
    await browser.closeTarget(targetId).catch(() => undefined);
    forgetTab(tabId);
    return `${url} did not open: ${refused}`;
  }
  await keepOpenedPage({ chatId, sessionId, tabId, targetId });
  return { tabId, targetId };
}

/**
 * Keeps a page a session opened with no tab as the chat's, the host keeping
 * it as a page tab in no group (`WorkspaceConfig.tablessPages`), and as a
 * tab that session opened (`noteOpenedTab`), its work in it noted, then
 * closes what puts the chat past the tabs it may keep out of sight.
 */
export async function keepOpenedPage({
  chatId,
  sessionId,
  tabId,
  targetId,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
  tabId: StoreId.Tab;
  targetId: BrowserTargetId;
}): Promise<void> {
  keepTablessPage({
    chatId,
    tabId,
    targetId,
    url:
      getWorkspaceConfig().browser.getTargetAddress(targetId) ?? "about:blank",
  });
  // Sending it to a page is this session's work in it.
  noteTabCommand({ tabId, targetId }, { chatId, sessionId });
  noteBrowserAgentActivity(targetId);
  await noteOpenedTab(chatId, targetId, sessionId);
  // One more tab out of sight may put the chat past what it may keep.
  void closeTabsOverCap(chatId).catch(report);
}

/** Has the host keep a page with no tab as the chat's (`WorkspaceConfig.tablessPages`), and starts its page's clock. */
export function keepTablessPage({
  chatId,
  tabId,
  targetId,
  url,
}: {
  chatId: ChatId;
  tabId: StoreId.Tab;
  targetId: BrowserTargetId;
  url: string;
}): void {
  getWorkspaceConfig().tablessPages?.keep({ chatId, tabId, url });
  // Its page lives by the rules a tab's does (`page-lifetime.ts`): it sleeps
  // out of sight, and unloads, which closes a page with no tab, once left
  // alone long enough.
  try {
    getWorkspaceRef().registerBrowserTarget(targetId);
  } catch {
    // No workspace running, as in tests: nothing keeps the page's clock.
  }
}

/**
 * Sends a page that was just made to its first address and waits for the
 * load, capped. Returns the browser's message when it refused the address
 * outright (`Cannot navigate to invalid URL`), which leaves the page blank.
 */
export async function loadInNewTab(
  browser: WorkspaceConfig["browser"],
  targetId: BrowserTargetId,
  url: string,
): Promise<string | undefined> {
  const gate = createMainFrameLoadGate();
  const stop = watchBrowserEvents(browser, targetId, {
    onEvent: (method, params, frame) => {
      if (frame === undefined) {
        gate.observe(method, params);
      }
    },
  });
  try {
    await browser.sendCommand(targetId, "Page.enable", {});
    const load = gate.nextMainFrameLoad(NAVIGATE_HOLD_CAP_MS);
    const result = await browser
      .sendCommand(targetId, "Page.navigate", { url })
      .then(
        (answer: unknown) => ({ answer }),
        (error: unknown) => ({
          refused: error instanceof Error ? error.message : String(error),
        }),
      );
    if ("answer" in result && hasLoaderId(result.answer)) {
      await load.promise;
    } else {
      load.cancel();
    }
    return "refused" in result ? result.refused : undefined;
  } catch {
    // A guest that went away mid-load: the agent hears it as a closed tab.
    return undefined;
  } finally {
    stop();
  }
}
