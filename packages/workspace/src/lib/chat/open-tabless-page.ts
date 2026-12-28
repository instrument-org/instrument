import { type Refused } from "../../schemas/refused";
import { StoreId } from "../../schemas/store-id";
import { NO_PAGE_OPENED } from "../../schemas/window-tab";
import {
  type AgentSession,
  type BrowserConfig,
  type BrowserTargetId,
  browserTargetOf,
  type PageToOpen,
} from "../../types";
import { noteBrowserAgentActivity } from "../browser-agent-activity";
import { resolveChat } from "../record-folders";
import { report } from "../reporter";
import { forgetTab, noteTabCommand } from "../tab-activity";
import { type TabHost } from "../tab-host";
import { actOnTabs } from "./act-on-tabs";
import { noteOpenedTab } from "./chat-tabs";
import { chatDownloadsFolder } from "./page-downloads";
import { closeTabsOverCap } from "./tab-cap";
import { type Workspace } from "../workspace";

/** What keeps a page as the chat's reads of the in-app browser. */
type KeepingBrowser = Pick<
  BrowserConfig,
  "getTargetAddress" | "listTargets" | "personInputAt"
>;

/** A page as the agent and the app name it. */
interface OpenedPage {
  tabId: StoreId.Tab;
  targetId: BrowserTargetId;
}

/**
 * Opens a page at `url` for a session's own work with no tab in the window
 * (`TabHost.pages`), kept as a tab the session opened. Answers the
 * page, by the id agents name it by, once it has loaded; that the address is
 * a file, whose download is the chat's and which keeps no page; or why it
 * did not open. One taken back by `signal`, or by the Stop of the session's
 * agent-browser command (`endOpensWith`), leaves no page.
 */
export async function openTablessPage({
  browser,
  signal,
  tabHost,
  url,
  workspace,
  ...by
}: AgentSession & {
  browser: KeepingBrowser;
  signal?: AbortSignal | undefined;
  tabHost: TabHost;
  url: string;
  workspace: Workspace;
}): Promise<OpenedPage | Refused | { download: true }> {
  const tabId = StoreId.newTabId();
  const targetId = browserTargetOf(tabId);
  // The session's before it loads, as what its page opens or downloads
  // while it does is.
  noteTabCommand(browser, { tabId, targetId }, by);
  const opened = await askForPage(tabHost, { address: url, by, tabId }, signal);
  if (!("address" in opened)) {
    forgetTab(tabId);
    return opened;
  }
  await keepAsOpenedBy({ browser, by, tabHost, tabId, workspace });
  return { tabId, targetId };
}

/**
 * Opens a blank page for a session, the chat's from its first address on
 * (`whenPageKept`). Until then it is only the asker's, who closes it
 * (`closeBlankPage`).
 */
export async function openBlankPage({
  signal,
  tabHost,
  ...by
}: AgentSession & {
  signal?: AbortSignal | undefined;
  tabHost: Pick<TabHost, "pages" | "tabs">;
}): Promise<OpenedPage | Refused> {
  const tabId = StoreId.newTabId();
  const opened = await askForPage(tabHost, { by, tabId }, signal);
  if ("refused" in opened) {
    return opened;
  }
  return { tabId, targetId: browserTargetOf(tabId) };
}

/** Closes a blank page that has gone nowhere; one that has stays, as the chat's. */
export async function closeBlankPage(
  tabHost: Pick<TabHost, "pages">,
  tabId: StoreId.Tab,
): Promise<void> {
  await tabHost.pages?.close(tabId).catch(() => undefined);
}

/** Has the app open a page, until any of what may take the call back does. */
async function askForPage(
  tabHost: Pick<TabHost, "pages" | "tabs">,
  page: Pick<PageToOpen, "address" | "by" | "tabId">,
  signal: AbortSignal | undefined,
): Promise<Refused | { address: string } | { download: true }> {
  const { pages } = tabHost;
  if (pages === undefined) {
    return { refused: NO_PAGE_OPENED };
  }
  const { address, by, tabId } = page;
  const downloadsTo = chatDownloadsFolder(by.chatId);
  const command = commandSignals.get(by.sessionId);
  const taken = AbortSignal.any([
    ...(signal === undefined ? [] : [signal]),
    ...(command === undefined ? [] : [command]),
  ]);
  try {
    return await pages.open(
      { ...page, ...(downloadsTo === undefined ? {} : { downloadsTo }) },
      taken,
    );
  } catch {
    if (taken.aborted) {
      // The app may have kept it before it heard the call was taken back,
      // its answer on the way: nobody waits for that page any longer.
      await (address === undefined
        ? closeBlankPage(tabHost, tabId)
        : actOnTabs({
            action: { kind: "close", tabId },
            askedBy: by.chatId,
            group: resolveChat(by.chatId),
            tabHost,
          }).catch(() => undefined));
    }
    return { refused: NO_PAGE_OPENED };
  }
}

/**
 * Keeps in the workspace what goes with a page the app keeps as the chat's:
 * its clock, that its session is at work in it, and that the session opened
 * it, which closes what puts the chat past the tabs it may keep out of
 * sight.
 */
async function keepAsOpenedBy({
  browser,
  by,
  tabHost,
  tabId,
  workspace,
}: {
  browser: KeepingBrowser;
  by: AgentSession;
  tabHost: Pick<TabHost, "tablessPages" | "tabs">;
  tabId: StoreId.Tab;
  workspace: Workspace;
}): Promise<void> {
  const targetId = browserTargetOf(tabId);
  startPageClock(workspace, targetId);
  // Sending it to a page is this session's work in it.
  noteTabCommand(browser, { tabId, targetId }, by);
  noteBrowserAgentActivity(targetId);
  await noteOpenedTab(by.chatId, targetId, by.sessionId);
  // One more tab out of sight may put the chat past what it may keep.
  void closeTabsOverCap({ browser, chatId: by.chatId, tabHost }).catch(report);
}

/**
 * Starts the clock of a page with no tab, which lives by the rules a tab's
 * does (`page-lifetime.ts`): it sleeps out of sight, and unloads, which
 * closes a page with no tab, once left alone long enough.
 */
export function startPageClock(
  workspace: Workspace,
  targetId: BrowserTargetId,
): void {
  workspace.registerBrowserTarget(targetId);
}

/** What waits for each blank page to become the chat's (`whenPageKept`). */
const keptListeners = new Map<StoreId.Tab, (kept: Promise<void>) => void>();

/**
 * Calls `listener` as the blank page `tabId` goes to its first address and
 * is the chat's, with what settles once the chat's records say so, unless
 * the answer is called first.
 */
export function whenPageKept(
  tabId: StoreId.Tab,
  listener: (kept: Promise<void>) => void,
): () => void {
  keptListeners.set(tabId, listener);
  return () => {
    keptListeners.delete(tabId);
  };
}

/** The app keeps a blank page opened for a session as its chat's: the page has gone to its first address. */
export function notePageKept(page: Parameters<typeof keepAsOpenedBy>[0]): void {
  const { tabId } = page;
  const kept = keepAsOpenedBy(page);
  kept.catch(report);
  const listener = keptListeners.get(tabId);
  keptListeners.delete(tabId);
  listener?.(kept);
}

/** The Stop of the agent-browser command each session is running. */
const commandSignals = new Map<StoreId.Session, AbortSignal>();

/**
 * Takes back the pages the session's agent-browser opens as its command
 * runs once `signal` aborts, until the answer is called: agent-browser's
 * daemon, which asks for them, goes on after the command it ran for is
 * stopped.
 */
export function endOpensWith(
  sessionId: StoreId.Session,
  signal: AbortSignal,
): () => void {
  commandSignals.set(sessionId, signal);
  return () => {
    if (commandSignals.get(sessionId) === signal) {
      commandSignals.delete(sessionId);
    }
  };
}
