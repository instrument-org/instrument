import type { Protocol } from "devtools-protocol";

import { WebSocket } from "ws";

import { isLocalAddress } from "../../../lib/local-page-address";
import { chatDir, resolveChat } from "../../../lib/record-folders";
import { askWindow } from "../../../lib/chat/window-tab";
import {
  keepOpenedPage,
  openTablessPage,
} from "../../../lib/chat/open-tabless-page";
import { sessionLayout } from "../../../lib/session-layout";
import { chatPageTabs, forgetOpenedTabs } from "../../../lib/chat/chat-tabs";
import { liveTabTitles, tabPage } from "../../../lib/chat/tab-page";
import { getBrowserSessionDir } from "../../../lib/chat-dir-utils";
import { getChatState } from "../../../lib/chat-record";
import {
  forgetTab,
  lastActOf,
  noteSessionTab,
  noteTabCommand,
  registerTabAnnouncer,
  registerTabCloser,
  tabOfSession,
  takenOverFrom,
} from "../../../lib/tab-activity";
import { forgetPageRequests, notePageEvent } from "../../../lib/page-requests";
import { refuseAmbiguousRoleFind } from "../../../lib/strict-role-find";
import { StoreId } from "../../../schemas/store-id";
import { type ChatId } from "../../../schemas/chat-id";
import {
  type BrowserTargetId,
  browserTargetOf,
  type WorkspaceConfig,
} from "../../../types";
import { type WorkspaceServerParentRef } from "../types";
import {
  type CdpEventFrame,
  type CdpRequest,
  type CdpResponse,
  createLocalFileGate,
  filesOfCommand,
  isExtensionPage,
  isLivenessCheck,
  notYourFile,
  notYourFiles,
  notYourPage,
  openTargetSession,
  parseCdpMessage,
  type TargetSession,
} from "./cdp-bridge";

/** A tab of the chat's, by the id the agent and the conversation both name it by. */
interface Tab {
  tabId: string;
  targetId: BrowserTargetId;
  /** The page's title while it has no guest, as the window keeps it. */
  title: string;
  /** The page's address: the guest's, or the one the window keeps for it while it has none. */
  url: string;
}

/**
 * A tab the agent attached to. Its session opens with the page: at once for
 * a page that is up, and for one that was let go as the agent activates the
 * tab or a command other than its liveness check reaches it, so attaching to
 * every tab of the chat and checking each (which agent-browser does as it
 * connects) brings back no page nobody drives.
 */
interface Attached {
  opening?: Promise<TargetSession | undefined>;
  session?: TargetSession;
  sessionId: string;
  tab: Tab;
}

/**
 * The browser a session of a chat sees: the page tabs of its chat that its
 * agents opened, for the chat's own conversation and each of its tasks
 * alike, and a tab of the user's once the agent names it.
 *
 * agent-browser speaks to a whole browser (it discovers pages, attaches to
 * each on a flat session, opens and closes tabs), so this answers the
 * `Target.*` domain truthfully over the chat's tabs as the window lists them
 * rather than pinning the connection to one page. Each tab is known to the
 * agent by the window's id for it, the one the conversation's note uses. A
 * tab no agent opened and the session never worked in is the user's, and is
 * listed only once the agent names it (`announceOne`), so a command that
 * names no tab never lands in it. The
 * tabs the session worked in and nobody used since come first, the latest
 * first, so a daemon that reconnects starts where it left off; a session
 * with no such tab gets a blank page of its own to start in, so its first
 * `open` never takes a page someone else is on. A page the agent opens has
 * no tab in the window (`WorkspaceConfig.tablessPages`) until it is shown or the agent
 * clicks or types in it: one opened at an address is the chat's at once,
 * and a blank page, the start page or one asked for with no address,
 * becomes the chat's as it first goes somewhere (`keep`); one that never
 * does is closed with the connection. Closing one an agent
 * opened closes it; closing any other only lets go of it, since that tab is
 * the user's.
 * agent-browser refuses to close the only tab it has, so the wrapper asks
 * for that one to be closed here (`closeChatTab` in `tab-activity.ts`), and
 * the blank page agent-browser then makes itself is the session's start page.
 * Nothing here ever selects a tab in the window: switching tabs is the
 * agent's business alone.
 *
 * A tab another session or the person opens after the agent connected is
 * not announced on its own, since agent-browser makes a tab it discovers its
 * active one: the wrapper announces it when the agent names it
 * (`announceChatTab` in `tab-activity.ts`), and the next connection lists
 * it when an agent opened it.
 *
 * Each attached tab is a `TargetSession` (`cdp-bridge.ts`), so the
 * local-file gate, the held navigate, and the teardown hold per tab.
 */
export function handleTaskCdpClient(
  clientWs: WebSocket,
  { sessionId, chatId }: { sessionId: StoreId.Session; chatId: ChatId },
  workspaceConfig: WorkspaceConfig,
  workspaceRef: WorkspaceServerParentRef,
) {
  const { browser } = workspaceConfig;
  const actor = { chatId, sessionId };
  const attached = new Map<string, Attached>();
  /** Per attached tab, the watch that tells the agent where the tab has gone. */
  const watches = new Map<string, () => void>();
  /** The tabs the agent has been told of. */
  const announced = new Map<string, Tab>();
  /** Of those, the ones an agent of the chat opened. */
  const agentOpened = new Set<string>();
  /** A download setting the agent asked for, applied to every tab it attaches to. */
  let downloadBehavior: unknown;
  let closed = false;
  /** Whether this connection has looked for a tab for the session to start in. */
  let started = false;
  /** The blank page the session was given to start in, until it gets a tab or closes. */
  let startTab: Tab | undefined;
  /**
   * The blank pages this connection made that have not gone anywhere yet,
   * each with the watch that makes it the chat's as it does.
   */
  const pending = new Map<string, { stop: () => void; tab: Tab }>();
  // Browser-level commands and events run in arrival order; a page's own
  // commands run in their session's order, beside the others.
  let queue = Promise.resolve();

  const send = (payload: CdpEventFrame | CdpResponse) => {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify(payload));
    }
  };
  const answer = (id: number, result: unknown) => {
    send({ id, result });
  };
  const refuse = (id: number, message: string) => {
    send({ error: { code: -32_000, message }, id });
  };
  /** A browser-level event, which carries no session. */
  const event = (method: string, params: unknown) => {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ method, params }));
    }
  };

  /**
   * When the session last worked in a tab nobody else has used since, or
   * nothing: a tab another session or the person used after it is theirs
   * now, and the session does not start there again.
   */
  const ownLast = (tab: Tab) =>
    takenOverFrom(tab, sessionId) ? undefined : lastActOf(tab.tabId, sessionId);

  /**
   * The chat's page tabs, the ones the session worked in and nobody used
   * since first, the latest first, then this connection's pages with no tab
   * yet, then the rest in the strip's order. With no window to ask, the tabs
   * the agent was told of whose pages are still up.
   */
  const tabs = async (): Promise<Tab[]> => {
    const listed = await chatPageTabs(chatId);
    const found: Tab[] = listed
      ? [
          ...[...pending.values()]
            .map(({ tab }) => tab)
            .filter((tab) => !listed.some((entry) => entry.id === tab.tabId)),
          ...listed.map((tab) => ({
            tabId: tab.id,
            targetId: tab.targetId,
            title: tab.title,
            url: browser.getTargetAddress(tab.targetId) ?? tab.url,
          })),
        ]
      : [...announced.values()].filter(
          (tab) => browser.getTargetMeta(tab.targetId) !== null,
        );
    return found
      .map((tab, index) => ({
        at: ownLast(tab) ?? -1,
        index,
        tab,
      }))
      .toSorted((a, b) => b.at - a.at || a.index - b.index)
      .map(({ tab }) => tab);
  };

  /** Brings back the guest of a tab whose page was let go, before it is driven. */
  const bringBack = async (tab: Tab): Promise<boolean> => {
    if (browser.getTargetMeta(tab.targetId)) {
      return true;
    }
    const restored = await askWindow({
      action: { kind: "restore", tabId: tab.tabId },
      askedBy: chatId,
      group: resolveChat(chatId),
    });
    if (restored?.tabId === undefined) {
      return false;
    }
    // The window opens the guest; asking here as well waits for it to
    // attach, and asking twice for one tab makes one guest.
    await browser.createTarget(tab.targetId, getBrowserSessionDir());
    return true;
  };

  const targetInfo = (
    tab: Tab,
    titles: Map<BrowserTargetId, string>,
  ): Protocol.Target.TargetInfo => {
    const page = tabPage(browser, tab.targetId, { listed: tab, titles });
    return {
      attached: attached.has(tab.tabId),
      canAccessOpener: false,
      targetId: tab.tabId,
      title: page.title ?? tab.title,
      type: "page",
      url: page.url ?? tab.url,
    };
  };

  const detach = (tabId: string) => {
    watches.get(tabId)?.();
    watches.delete(tabId);
    const entry = attached.get(tabId);
    if (entry) {
      attached.delete(tabId);
      entry.session?.end();
      event("Target.detachedFromTarget", {
        sessionId: entry.sessionId,
        targetId: tabId,
      });
    }
  };

  /** Tells the agent a tab is gone from its browser, whether closed or let go. */
  const forget = (tabId: string) => {
    detach(tabId);
    if (announced.delete(tabId)) {
      event("Target.targetDestroyed", { targetId: tabId });
    }
  };

  /**
   * Whether the session's page commands may go to a tab: the one it is in
   * (`tabOfSession`), a blank page of its own, or a page an agent opened
   * that nobody has used since the session did. agent-browser moves to a
   * neighbor when its tab closes and tells its agent nothing, so a command
   * for any other tab is one its agent never meant for it: the keys would go
   * into the person's page, after whatever they had typed there.
   */
  const mayWorkIn = (tab: Tab) => {
    const last = tabOfSession(sessionId);
    return (
      last === tab.tabId ||
      pending.has(tab.tabId) ||
      (ownLast(tab) !== undefined &&
        (last === undefined || agentOpened.has(tab.tabId)))
    );
  };

  const announce = async (tab: Tab) => {
    if (!announced.has(tab.tabId)) {
      announced.set(tab.tabId, tab);
      if (await openedByAgent(tab)) {
        agentOpened.add(tab.tabId);
      }
      event("Target.targetCreated", {
        targetInfo: targetInfo(tab, await liveTabTitles(browser)),
      });
    }
  };

  /**
   * Opens a page of the chat's at `address` with no tab in the window
   * (`openTablessPage`), kept as one this session opened.
   */
  const openTab = async (address: string): Promise<string | Tab> => {
    const opened = await openTablessPage({ chatId, sessionId, url: address });
    return typeof opened === "string"
      ? opened
      : { ...opened, title: "", url: address };
  };

  /**
   * Makes a blank page of this connection's, which becomes the chat's, still
   * with no tab, the first time its main frame goes somewhere (`keep`), so
   * every session can drive it.
   */
  const openPage = async (): Promise<string | Tab> => {
    const tabId = StoreId.newTabId();
    const targetId = browserTargetOf(tabId);
    const made = await browser
      .createTarget(targetId, getBrowserSessionDir())
      .then(() => true)
      .catch(() => false);
    if (!made) {
      return "The browser did not open a page. Try again.";
    }
    const tab: Tab = { tabId, targetId, title: "", url: "about:blank" };
    const stop = browser.subscribeEvents(
      targetId,
      () => {
        pending.get(tabId)?.stop();
        pending.delete(tabId);
      },
      (method, params, frame) => {
        if (
          frame === undefined &&
          method === "Page.frameNavigated" &&
          isMainFrame(params) &&
          frameUrl(params) !== "about:blank"
        ) {
          queue = queue
            .then(() => keep(tabId))
            .catch(workspaceConfig.captureException);
        }
      },
    );
    pending.set(tabId, { stop, tab });
    // Its navigations are what make it the chat's, whether or not the agent
    // switches the Page domain on.
    await browser.sendCommand(targetId, "Page.enable", {}).catch(noop);
    return tab;
  };

  /**
   * Keeps a page of this connection's that went somewhere as the chat's,
   * with no tab (`keepOpenedPage`), so it outlives the connection.
   */
  const keep = async (tabId: StoreId.Tab) => {
    const waiting = pending.get(tabId);
    if (!waiting || closed) {
      return;
    }
    waiting.stop();
    pending.delete(tabId);
    agentOpened.add(tabId);
    if (startTab?.tabId === tabId) {
      startTab = undefined;
    }
    await keepOpenedPage({
      chatId,
      sessionId,
      tabId,
      targetId: waiting.tab.targetId,
    });
  };

  /** Closes a page of this connection's that never got a tab: it has only its guest. */
  const closePage = async (tabId: string) => {
    const waiting = pending.get(tabId);
    if (!waiting) {
      return;
    }
    waiting.stop();
    pending.delete(tabId);
    forgetTab(waiting.tab.tabId);
    await browser.closeTarget(waiting.tab.targetId).catch(noop);
  };

  /**
   * Closes the session's start page once it has served its purpose: the
   * session opened a tab of its own or went to work in another one, and the
   * start page never went anywhere, so it never had a tab.
   */
  const closeStartTab = async () => {
    const tab = startTab;
    startTab = undefined;
    if (!tab || !pending.has(tab.tabId)) {
      return;
    }
    forget(tab.tabId);
    await closePage(tab.tabId);
  };

  /**
   * Brings what the agent knows up to the window: tabs closed since are
   * forgotten, and the chat's tabs the agent may work in unnamed announced:
   * this connection's pages with no tab yet, the tabs the chat's agents
   * opened, the ones the session worked in and nobody used since, and those
   * it was already told of. A session that has worked in none of them, or
   * only in ones someone else has used since, first gets a blank page of its
   * own, listed first, which agent-browser starts in. It gets a tab once it
   * goes somewhere, and closes once the session opens a tab or goes to work
   * in another first (`closeStartTab`).
   */
  const reconcile = async () => {
    const all = await tabs();
    const { openedTabs } = await getChatState(chatDir(chatId));
    const opened = new Set<string>(openedTabs.map((tab) => tab.id));
    let now = all.filter(
      (tab) =>
        pending.has(tab.tabId) ||
        announced.has(tab.tabId) ||
        isOpened(opened, tab) ||
        ownLast(tab) !== undefined,
    );
    if (!started && !now.some((tab) => ownLast(tab) !== undefined)) {
      started = true;
      const own = await openPage();
      if (typeof own !== "string") {
        startTab = own;
        now = [own, ...now];
      }
    }
    started = true;
    const ids = new Set([...all, ...now].map((tab) => tab.tabId));
    for (const tabId of announced.keys()) {
      if (!ids.has(tabId)) {
        forget(tabId);
      }
    }
    for (const tab of now) {
      await announce(tab);
    }
    return now;
  };

  /**
   * Tells the agent each time a tab's page changes, the way a browser does:
   * agent-browser keeps each tab's address and title from these, so without
   * them a tab it drove by clicks still lists the page it opened, and one
   * whose page sets its title from script lists the title it loaded with.
   */
  const watch = (tab: Tab) => {
    const told = async () => {
      if (attached.has(tab.tabId)) {
        event("Target.targetInfoChanged", {
          targetInfo: targetInfo(tab, await liveTabTitles(browser)),
        } satisfies Protocol.Target.TargetInfoChangedEvent);
      }
    };
    const tell = () => {
      queue = queue.then(told).catch(workspaceConfig.captureException);
    };
    const stopEvents = browser.subscribeEvents(
      tab.targetId,
      noop,
      (method, params, frame) => {
        if (frame !== undefined) {
          return;
        }
        if (
          method === "Page.loadEventFired" ||
          (method === "Page.frameNavigated" && isMainFrame(params))
        ) {
          tell();
        }
      },
    );
    const stopTitle = browser.subscribeTitle?.(tab.targetId, tell) ?? noop;
    watches.set(tab.tabId, () => {
      stopEvents();
      stopTitle();
    });
  };

  const open = (entry: Attached): TargetSession => {
    const { tab } = entry;
    const session = openTargetSession({
      // The user closed the tab, or the window it was in, or another window
      // took its page, which is then a new page of the same tab: the agent
      // hears that tab come back, to attach to again.
      onDetach: () => {
        forgetPageRequests(sessionId, tab.targetId);
        forget(tab.tabId);
        queue = queue
          .then(async () => {
            if (!closed && browser.getTargetMeta(tab.targetId)) {
              await announce(tab);
            }
          })
          .catch(workspaceConfig.captureException);
      },
      readLayout: () => sessionLayout({ chatId, sessionId }),
      // A `find role` the wrapper armed a check for, which matched more
      // than one element, does nothing (`strict-role-find.ts`).
      refuseAnswer: (method, result) =>
        refuseAmbiguousRoleFind(sessionId, method, result),
      // What the agent hears of the page's requests is what its next read
      // waits for (`page-requests.ts`).
      send: (payload) => {
        if ("method" in payload) {
          notePageEvent(sessionId, {
            event: payload,
            pageAddress: () => browser.getTargetAddress(tab.targetId),
            pageSession: entry.sessionId,
            targetId: tab.targetId,
          });
        }
        send(payload);
      },
      sessionId: entry.sessionId,
      targetId: tab.targetId,
      workspaceConfig,
      workspaceRef,
    });
    entry.session = session;
    watch(tab);
    if (downloadBehavior !== undefined) {
      void browser
        .sendCommand(
          tab.targetId,
          "Browser.setDownloadBehavior",
          downloadBehavior,
        )
        .catch(noop);
    }
    return session;
  };

  const attach = (tab: Tab): string => {
    const existing = attached.get(tab.tabId);
    if (existing) {
      return existing.sessionId;
    }
    const entry: Attached = { sessionId: `session-${tab.tabId}`, tab };
    attached.set(tab.tabId, entry);
    if (browser.getTargetMeta(tab.targetId)) {
      open(entry);
    }
    return entry.sessionId;
  };

  /**
   * An attached tab's session, its page brought back first when it was let
   * go; undefined when it could not be. Commands that arrive while the page
   * is coming back share one ask of the window, and a page that did not come
   * back is asked for again by the next command.
   */
  const sessionOf = (entry: Attached): Promise<TargetSession | undefined> => {
    if (entry.session) {
      return Promise.resolve(entry.session);
    }
    if (entry.opening) {
      return entry.opening;
    }
    const opening: Promise<TargetSession | undefined> = current(entry)
      .then((tab) => tab !== undefined && bringBack(tab))
      .catch(() => false)
      .then((back) => {
        const session =
          back && !closed && attached.get(entry.tab.tabId) === entry
            ? open(entry)
            : undefined;
        if (!session && entry.opening === opening) {
          delete entry.opening;
        }
        return session;
      });
    entry.opening = opening;
    return opening;
  };

  /**
   * An attached tab as the window has it now, its entry moved to the page
   * drawing it: a tab on an HTML file gets a new page as it walks to a file
   * of another kind and back. Undefined for a tab the window no longer
   * lists, or, with no window to ask, the tab as it was.
   */
  const current = async (entry: Attached): Promise<Tab | undefined> => {
    const listed = await chatPageTabs(chatId);
    if (!listed) {
      return entry.tab;
    }
    const now = listed.find((tab) => tab.id === entry.tab.tabId);
    if (now && now.targetId !== entry.tab.targetId) {
      entry.tab = { ...entry.tab, targetId: now.targetId };
      if (announced.has(entry.tab.tabId)) {
        announced.set(entry.tab.tabId, entry.tab);
      }
    }
    return now ? entry.tab : undefined;
  };

  const createTarget = async (id: number, params: unknown) => {
    const url = (params as undefined | { url?: unknown })?.url;
    const address =
      typeof url === "string" && url !== "about:blank" ? url : undefined;
    if (address !== undefined && isExtensionPage(address)) {
      send({ error: notYourPage(address), id });
      return;
    }
    if (address !== undefined && isLocalAddress(address)) {
      // Asked of an address before any tab is at it, so no page is current.
      const gate = createLocalFileGate({
        currentUrl: noPageYet,
        readLayout: () => sessionLayout({ chatId, sessionId }),
      });
      if (!(await gate.mayOpen(address))) {
        send({ error: notYourFile(address), id });
        return;
      }
    }
    // agent-browser left with no tab makes itself a blank one before its
    // next command, whatever that is.
    const hasNoTab = announced.size === 0;
    const tab =
      address === undefined ? await openPage() : await openTab(address);
    if (typeof tab === "string") {
      refuse(id, tab);
      return;
    }
    await announce(tab);
    if (hasNoTab && address === undefined) {
      // The session's tab to start in again, which closes like the first
      // once the session opens a tab of its own.
      startTab = tab;
    } else {
      await closeStartTab();
    }
    noteSessionTab(sessionId, tab.tabId);
    answer(id, {
      targetId: tab.tabId,
    } satisfies Protocol.Target.CreateTargetResponse);
  };

  const openedByAgent = async (tab: Tab) => {
    const { openedTabs } = await getChatState(chatDir(chatId));
    return isOpened(new Set(openedTabs.map((opened) => opened.id)), tab);
  };

  /** Closes a tab in the window, with everything kept of it. */
  const closeInWindow = async (tab: Tab) => {
    await askWindow({
      action: { kind: "close", tabId: tab.tabId },
      askedBy: chatId,
      group: resolveChat(chatId),
    });
    await forgetOpenedTabs(chatId, new Set([tab.tabId, tab.targetId]));
    forgetTab(tab.tabId);
  };

  const closeTarget = async (id: number, params: unknown) => {
    const tabId = (params as undefined | { targetId?: unknown })?.targetId;
    const tab = (await tabs()).find((entry) => entry.tabId === tabId);
    if (!tab) {
      answer(id, { success: false });
      return;
    }
    forget(tab.tabId);
    if (pending.has(tab.tabId)) {
      await closePage(tab.tabId);
      answer(id, {
        success: true,
      } satisfies Protocol.Target.CloseTargetResponse);
      return;
    }
    // A tab an agent opened is an agent's to close; any other is the
    // user's, and closing it only lets go of it.
    if (await openedByAgent(tab)) {
      await closeInWindow(tab);
    }
    answer(id, { success: true } satisfies Protocol.Target.CloseTargetResponse);
  };

  const handleBrowserCommand = async (message: CdpRequest) => {
    const { id, method, params } = message;
    switch (method) {
      case "Target.activateTarget": {
        // Which tab the agent works in is its own business; the window keeps
        // what the user has up. agent-browser activates a tab whose page did
        // not answer its liveness check to bring the page back, as it picks
        // that tab to work in, so a page that was let go comes back here.
        const tabId = (params as undefined | { targetId?: unknown })?.targetId;
        const entry =
          typeof tabId === "string" ? attached.get(tabId) : undefined;
        if (entry && !entry.session) {
          void sessionOf(entry);
        }
        answer(id, {});
        return;
      }
      case "Target.attachToTarget": {
        const tabId = (params as undefined | { targetId?: unknown })?.targetId;
        const tab = (await tabs()).find((entry) => entry.tabId === tabId);
        if (!tab) {
          refuse(id, `Target ${String(tabId)} is not one of this chat's tabs`);
          return;
        }
        await announce(tab);
        answer(id, {
          sessionId: attach(tab),
        } satisfies Protocol.Target.AttachToTargetResponse);
        return;
      }
      case "Target.closeTarget": {
        await closeTarget(id, params);
        return;
      }
      case "Target.createBrowserContext":
      case "Target.disposeBrowserContext": {
        // Electron doesn't support CDP browser context management. A synthetic
        // context lets agent-browser's recording flow proceed.
        answer(id, {
          browserContextId: `context-${chatId}`,
        } satisfies Protocol.Target.CreateBrowserContextResponse);
        return;
      }
      case "Target.createTarget": {
        await createTarget(id, params);
        return;
      }
      case "Target.getTargetInfo": {
        // `record start` asks this on its tab's session, to attach to the
        // tab it records.
        const named = (params as undefined | { targetId?: unknown })?.targetId;
        const tabId =
          typeof named === "string"
            ? named
            : [...attached.values()].find(
                (entry) => entry.sessionId === message.sessionId,
              )?.tab.tabId;
        const tab = (await tabs()).find((entry) => entry.tabId === tabId);
        if (!tab) {
          refuse(id, `Target ${String(tabId)} is not one of this chat's tabs`);
          return;
        }
        answer(id, {
          targetInfo: targetInfo(tab, await liveTabTitles(browser)),
        } satisfies Protocol.Target.GetTargetInfoResponse);
        return;
      }
      case "Target.getTargets": {
        const now = await reconcile();
        const titles = await liveTabTitles(browser);
        answer(id, {
          targetInfos: now.map((tab) => targetInfo(tab, titles)),
        } satisfies Protocol.Target.GetTargetsResponse);
        return;
      }
      case "Target.setAutoAttach":
      case "Target.setDiscoverTargets": {
        // The tabs are announced as the window lists them, whichever of
        // these the agent asked for; nothing else in the app is ever a
        // target here.
        await reconcile();
        answer(id, {});
        return;
      }
      default: {
        break;
      }
    }
    if (method.startsWith("Target.")) {
      send({ error: { code: -32_601, message: "Method not found" }, id });
      return;
    }
    if (method === "Browser.setDownloadBehavior") {
      const files = filesOfCommand(method, params);
      const gate = createLocalFileGate({
        currentUrl: noPageYet,
        readLayout: () => sessionLayout({ chatId, sessionId }),
      });
      if (files && !(await gate.mayUseFiles(files.paths, files.op))) {
        send({ error: notYourFiles(files.paths), id });
        return;
      }
      downloadBehavior = params ?? {};
      await Promise.all(
        [...attached.values()].flatMap(({ session, tab }) =>
          session
            ? [
                browser
                  .sendCommand(tab.targetId, method, downloadBehavior)
                  .catch(noop),
              ]
            : [],
        ),
      );
      answer(id, {});
      return;
    }
    // A page's own command arrives on its session, behind that page's file
    // gate and teardown. Sent here with none, it would reach a tab with
    // neither, so only the Browser domain is taken here; agent-browser's
    // provider connection is never a direct page, so it sends nothing else
    // without a session.
    if (!method.startsWith("Browser.")) {
      send({ error: { code: -32_601, message: "Method not found" }, id });
      return;
    }
    // Anything else asked of the browser as a whole (its version, the window
    // a tab is in) is answered by a tab whose page is up, the one it names
    // or the first.
    const named = (params as undefined | { targetId?: unknown })?.targetId;
    const live = (await tabs()).filter(
      (entry) => browser.getTargetMeta(entry.targetId) !== null,
    );
    const tab = live.find((entry) => entry.tabId === named) ?? live[0];
    if (!tab) {
      refuse(id, "This chat has no tab open.");
      return;
    }
    browser
      .sendCommand(tab.targetId, method, withTarget(params, tab))
      .then((result) => {
        answer(id, result);
      })
      .catch((error: unknown) => {
        refuse(id, error instanceof Error ? error.message : "Command failed");
      });
  };

  clientWs.on("message", (data) => {
    const message = parseCdpMessage(data);
    if (!message) {
      return;
    }
    const { sessionId: on } = message;
    // The Target domain is answered here over the chat's tabs, whichever
    // session it arrives on: forwarded on a tab's session it would reach a
    // debugger that sees every Electron target, the app window among them.
    // Asking for a page's frames is the one exception, which the tab's
    // session forwards with only frames attached.
    if (
      on &&
      message.method.startsWith("Target.") &&
      message.method !== "Target.setAutoAttach"
    ) {
      queue = queue
        .then(() => handleBrowserCommand(message))
        .catch(workspaceConfig.captureException);
      return;
    }
    if (on) {
      const entry = [...attached.values()].find((each) =>
        each.session ? each.session.owns(on) : each.sessionId === on,
      );
      if (!entry) {
        refuse(message.id, `No session ${on}`);
        return;
      }
      // Bringing a page to the front would pull the user's window to it,
      // which is not the agent's to do. agent-browser sends this as its
      // agent names a tab, so it says which one the session is in.
      if (message.method === "Page.bringToFront") {
        noteSessionTab(sessionId, entry.tab.tabId);
        answer(message.id, {});
        return;
      }
      if (isPageWork(message.method, message.params)) {
        if (!mayWorkIn(entry.tab)) {
          refuse(message.id, notYourTab(entry.tab));
          return;
        }
        noteSessionTab(sessionId, entry.tab.tabId);
        noteTabCommand(entry.tab, actor);
        // Work in another tab is the session having switched to it.
        if (startTab && entry.tab.tabId !== startTab.tabId) {
          queue = queue
            .then(closeStartTab)
            .catch(workspaceConfig.captureException);
        }
      }
      if (entry.session) {
        entry.session.run(message);
        return;
      }
      // agent-browser checks every tab it attached to this way as it
      // connects, to start in one whose page answers, and a page that was
      // let go answers nothing, as a discarded tab in Chrome does. Bringing
      // each back for it would bring back every page of the chat at once.
      if (
        !entry.opening &&
        browser.getTargetMeta(entry.tab.targetId) === null &&
        isLivenessCheck(message.method, message.params)
      ) {
        refuse(message.id, NO_PAGE_SESSION);
        return;
      }
      void sessionOf(entry).then((session) => {
        if (session) {
          session.run(message);
        } else {
          refuse(
            message.id,
            `Tab ${entry.tab.tabId} is closed; there is no page to act on.`,
          );
        }
      });
      return;
    }
    queue = queue
      .then(() => handleBrowserCommand(message))
      .catch(workspaceConfig.captureException);
  });

  /** Tells this connection's agent of a tab of the chat it has not heard of, in order with its other commands. */
  const announceOne = (tabId: string) =>
    new Promise<boolean>((resolve) => {
      queue = queue
        .then(async () => {
          const tab = (await tabs()).find((entry) => entry.tabId === tabId);
          if (tab && !closed) {
            await announce(tab);
          }
          resolve(tab !== undefined);
        })
        .catch((error: unknown) => {
          resolve(false);
          workspaceConfig.captureException(error);
        });
    });
  const stopAnnouncing = registerTabAnnouncer(actor, announceOne);

  /**
   * Closes a tab an agent opened without agent-browser asking, in order with
   * its other commands: agent-browser refuses to close the only tab it has,
   * so the wrapper asks here instead (`closeChatTab`). agent-browser hears
   * the tab is gone, and makes itself a blank one when its next command
   * comes. A tab of the user's is left alone, agent-browser's hold on it
   * too.
   */
  const closeOne = (tabId: string) =>
    new Promise<boolean>((resolve) => {
      queue = queue
        .then(async () => {
          const tab = (await tabs()).find((entry) => entry.tabId === tabId);
          if (!tab) {
            // Gone from the window already.
            forget(tabId);
            resolve(false);
            return;
          }
          if (closed || !(await openedByAgent(tab))) {
            resolve(false);
            return;
          }
          forget(tab.tabId);
          await closeInWindow(tab);
          resolve(true);
        })
        .catch((error: unknown) => {
          resolve(false);
          workspaceConfig.captureException(error);
        });
    });
  const stopClosing = registerTabCloser(actor, closeOne);

  const end = () => {
    if (closed) {
      return;
    }
    closed = true;
    forgetPageRequests(sessionId);
    stopAnnouncing();
    stopClosing();
    for (const stop of watches.values()) {
      stop();
    }
    watches.clear();
    for (const entry of attached.values()) {
      entry.session?.end();
    }
    attached.clear();
    // A page that never went anywhere never had a tab, and nothing else
    // would close it.
    for (const tabId of pending.keys()) {
      void closePage(tabId);
    }
  };
  clientWs.on("close", end);
  clientWs.on("error", end);
}

/** What a command hears that would have gone to a tab its agent never picked. */
function notYourTab({ tabId }: Tab): string {
  return `This did nothing: the tab you were in is gone, and this would have gone to tab ${tabId}, which you did not pick. Pick a tab first: \`agent-browser tab <id>\` for an open one (\`agent-browser tab\` lists them), or \`agent-browser tab new <url>\`.`;
}

/** Domains whose every command acts on or reads the page, their switches aside. */
const PAGE_DOMAINS = ["Accessibility.", "DOM.", "DOMSnapshot.", "Input."];

/** Page and Runtime commands that act on or read the page. */
const PAGE_COMMANDS = new Set([
  "Page.captureScreenshot",
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.printToPDF",
  "Page.reload",
  "Runtime.callFunctionOn",
  "Runtime.evaluate",
]);

/**
 * Whether a command is a session's work in a page (a navigation, input, a
 * script, a snapshot or a read), which another session's next result names,
 * rather than agent-browser's bookkeeping: switching domains on or off,
 * attaching, and the `1` it evaluates to see whether a page answers.
 */
export function isPageWork(method: string, params: unknown): boolean {
  if (method.endsWith(".enable") || method.endsWith(".disable")) {
    return false;
  }
  if (method === "Runtime.evaluate") {
    return !isLivenessCheck(method, params);
  }
  return (
    PAGE_COMMANDS.has(method) ||
    PAGE_DOMAINS.some((domain) => method.startsWith(domain))
  );
}

/**
 * What a liveness check hears from a tab whose page was let go: Chrome's
 * error for a session it no longer has, which agent-browser reads as a page
 * that does not answer.
 */
const NO_PAGE_SESSION = "Session with given id not found";

/** The address a `Page.frameNavigated` names. */
function frameUrl(params: unknown): string | undefined {
  const url = (params as undefined | { frame?: { url?: unknown } })?.frame?.url;
  return typeof url === "string" ? url : undefined;
}

function isMainFrame(params: unknown): boolean {
  const frame = (params as undefined | { frame?: { parentId?: unknown } })
    ?.frame;
  return frame !== undefined && frame.parentId === undefined;
}

function noop() {
  // A best-effort command on a guest that may already be gone.
}

/** Whether the chat's state keeps a tab as one an agent opened: by the tab's id, or by its page's, as an earlier build kept it. */
function isOpened(opened: ReadonlySet<string>, tab: Tab): boolean {
  return opened.has(tab.tabId) || opened.has(tab.targetId);
}

function noPageYet(): string | undefined {
  return undefined;
}

/** A browser-level command's parameters, with the tab it names in the window's own terms. */
function withTarget(params: unknown, tab: Tab): unknown {
  if (typeof params === "object" && params !== null && "targetId" in params) {
    return { ...params, targetId: tab.targetId };
  }
  return params ?? {};
}
