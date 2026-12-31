import {
  getBrowserViewManager,
  type PopupPlace,
} from "@/electron-main/browser-view/manager";
import {
  notePageOpening,
  notePageSession,
  sessionOfPage,
} from "@/electron-main/browser-view/page-sessions";
import { notePageOpenedTab } from "@/electron-main/browser-view/workspace-browser";
import { browserSessionDir } from "@/electron-main/lib/main-place";
import { isQuitApproved } from "@/electron-main/lib/quit";
import { postToHost } from "@/electron-main/lib/tell-host";
import { publisher } from "@/electron-main/rpc/publisher";
import { onTabGroupsKept } from "@/electron-main/stores/workspace/kept-state";
import { askTabsInMain } from "@/electron-main/stores/workspace/serve-tab-asks";
import {
  isPageInTab,
  makeTabGuest,
} from "@/electron-main/stores/workspace/tab-guests";
import {
  keepTablessPage,
  tablessPages,
} from "@/electron-main/stores/workspace/tabless-pages";
import {
  agentChatTab,
  closeTabOfPage,
  guestHostOf,
  tabShowing,
} from "@/electron-main/windows/agent-tab-asks";
import {
  getAppWindows,
  hostWindowForGroup,
} from "@/electron-main/windows/app-window";
import { firstVisitOf } from "@/shared/window/tab-history";
import {
  loadInNewTab,
  onFirstAddress,
  whyNoPage,
} from "@instrument-org/workspace/browser";
import {
  AbsolutePathSchema,
  type BrowserTargetId,
  browserTargetOf,
  type StoreId,
} from "@instrument-org/workspace/schemas";
import { NO_PAGE_OPENED } from "@instrument-org/workspace/tabs";
import { type AgentPages } from "@instrument-org/workspace/workspace-host-protocol";
import { noop, sleep } from "radashi";

/**
 * How long an open whose address is a file waits for the download to end
 * before it answers, so the agent hears a small file is there rather than
 * on its way.
 */
const SMALL_DOWNLOAD_MS = 1000;

/** How long the browser has to start a download it said an address is. */
const DOWNLOAD_STARTS_MS = 2000;

/**
 * The pages agents work in with no tab in the window (`TabHost.pages`),
 * as one run of the workspace's host process asks for them, whose link
 * `closed` ends. A page is mounted out of sight in the window that would
 * show its chat, or in none while no window is open (`page-host.ts`), so
 * opening one takes nobody's focus.
 *
 * Until `open` has answered, the page is the call's: a call taken back, or
 * the run ending, closes it. What it answers at an address is kept already
 * as the chat's (`keepTablessPage`). A blank page is only the run's, closed
 * with it, until it first goes to an address; the run is told as it is kept
 * (`notePageKept`).
 */
export function agentPages(closed: AbortSignal): AgentPages {
  /** The blank pages this run has that have gone nowhere, each with what stops the wait for that. */
  const blank = new Map<StoreId.Tab, () => void>();
  const closeBlank = async (tabId: StoreId.Tab) => {
    const stopWaiting = blank.get(tabId);
    if (stopWaiting === undefined) {
      return;
    }
    stopWaiting();
    blank.delete(tabId);
    await closePage(browserTargetOf(tabId));
  };
  closed.addEventListener(
    "abort",
    () => {
      for (const tabId of blank.keys()) {
        void closeBlank(tabId);
      }
    },
    { once: true },
  );
  return {
    close: closeBlank,
    open: async ({ address, by, downloadsTo, tabId }, signal) => {
      const ended =
        signal === undefined ? closed : AbortSignal.any([closed, signal]);
      ended.throwIfAborted();
      const { browser, onTargetDestroyed } = getBrowserViewManager();
      const targetId = browserTargetOf(tabId);
      const takeBack = () => {
        void closePage(targetId);
      };
      ended.addEventListener("abort", takeBack, { once: true });
      notePageSession(targetId, {
        by,
        ...(downloadsTo === undefined ? {} : { downloadsTo }),
      });
      try {
        const host = hostWindowForGroup(undefined, by.chatId);
        const isMade = await browser
          .createTarget(
            targetId,
            AbsolutePathSchema.parse(browserSessionDir()),
            host === undefined ? undefined : { webContentsId: host },
          )
          .then(
            () => true,
            () => false,
          );
        ended.throwIfAborted();
        if (!isMade) {
          return { refused: NO_PAGE_OPENED };
        }
        if (address !== undefined) {
          const opened = await openAt(targetId, address);
          ended.throwIfAborted();
          if (!("address" in opened)) {
            await closePage(targetId);
            return opened;
          }
          // A page that closed itself as it loaded.
          if (browser.getTargetMeta(targetId) === null) {
            return { refused: NO_PAGE_OPENED };
          }
          keepTablessPage({
            chatId: by.chatId,
            tabId,
            url: browser.getTargetAddress(targetId) ?? address,
          });
          return opened;
        }
        const stopHearing = onFirstAddress(browser, targetId, () => {
          blank.get(tabId)?.();
          blank.delete(tabId);
          keepTablessPage({
            chatId: by.chatId,
            tabId,
            url: browser.getTargetAddress(targetId) ?? "about:blank",
          });
          postToHost({ by, tabId, type: "notePageKept" });
        });
        const stopWaiting = onTargetDestroyed(targetId, () => {
          stopHearing();
          blank.delete(tabId);
        });
        blank.set(tabId, () => {
          stopHearing();
          stopWaiting();
        });
        return { address: "about:blank" };
      } finally {
        ended.removeEventListener("abort", takeBack);
      }
    },
  };
}

async function closePage(targetId: BrowserTargetId): Promise<void> {
  await getBrowserViewManager().browser.closeTarget(targetId).catch(noop);
}

/** Sends a page just made to its address, and answers whether there is a page there, or a file. */
async function openAt(
  targetId: BrowserTargetId,
  address: string,
): ReturnType<AgentPages["open"]> {
  const { browser } = getBrowserViewManager();
  let hearDownload: (started: { ended: Promise<void> }) => void = noop;
  const download = new Promise<{ ended: Promise<void> }>((resolve) => {
    hearDownload = resolve;
  });
  const isOpen = notePageOpening(targetId, {
    address,
    becameDownload: (ended) => {
      hearDownload({ ended });
    },
  });
  try {
    const load = await loadInNewTab(browser, targetId, address);
    if ("loaded" in load) {
      return { address };
    }
    const started =
      "isDownload" in load && load.isDownload
        ? await Promise.race([
            download,
            sleep(DOWNLOAD_STARTS_MS).then(() => undefined),
          ])
        : undefined;
    if (started === undefined) {
      return { refused: whyNoPage(address, load) };
    }
    await Promise.race([started.ended, sleep(SMALL_DOWNLOAD_MS)]);
    return { download: true };
  } finally {
    isOpen();
  }
}

/**
 * Has what an agent's page opens go where `agentPopupPlace` puts it, and a
 * popup that closes itself take its tab with it where no app window has its
 * page to see to that: none is open, or the page is still out of sight
 * (`page-host.ts`).
 */
export function placeAgentPopups(): void {
  getBrowserViewManager().whenAgentPageOpens(agentPopupPlace, agentScreenPlace);
  publisher.subscribe(
    "browser.popup-closed",
    ({ hostId, openerId, targetId }) => {
      const isItsWindows = getAppWindows().some(
        ({ webContents }) => webContents.id === hostId,
      );
      if (!isItsWindows && !isQuitApproved()) {
        askTabsInMain({ args: [targetId, openerId], op: "popupClosed" });
      }
    },
  );
}

/**
 * Where what an agent's page opens goes, when main places it. From a page
 * with no tab: behind its chat's tab, where the chat has one in a tab group,
 * and else kept with no tab, as the page that opened it is. From a page a
 * tab shows, used last by an agent, with no window open: behind that tab, as
 * its window would put it. It is the opener's session's from the start, and
 * the session is told of it. Undefined for any other page, whose popup its
 * window places.
 */
function agentPopupPlace(
  opener: BrowserTargetId,
  { byAgent }: { byAgent: boolean },
): PopupPlace | undefined {
  if (isPageInTab(opener)) {
    const tab = tabShowing(opener);
    return byAgent && tab?.group !== undefined && getAppWindows().length === 0
      ? (popup) => {
          openBehindTab(tab, popup);
          notePageOpenedTab(opener, { tabId: popup.tabId, url: popup.url });
        }
      : undefined;
  }
  const chatId = chatOfTablessPage(opener);
  if (chatId === undefined) {
    return undefined;
  }
  return (popup) => {
    const { isLoaded, tabId, url } = popup;
    const chatTab = agentChatTab(chatId);
    if (chatTab === undefined) {
      makeTabGuest(
        { id: firstVisitOf(tabId), ...(isLoaded ? { isLoaded } : { url }) },
        hostWindowForGroup(undefined, chatId),
      );
      keepTablessPage({ chatId, tabId, url });
    } else {
      openBehindTab({ ...chatTab, openedBy: chatId }, popup);
    }
    notePageOpenedTab(opener, { tabId, url });
  };
}

/** The chat whose agent opened a page with no tab. */
function chatOfTablessPage(page: BrowserTargetId) {
  return (
    sessionOfPage(page)?.by?.chatId ??
    tablessPages.list().find(({ targetId }) => targetId === page)?.chatId
  );
}

/**
 * Where a screen of the app opens for a link an agent pressed on a page:
 * after the page's own tab, or, for a page with no tab, `after` its chat's.
 * Undefined with no window open to show it, or no tab of the chat's.
 */
function agentScreenPlace(
  opener: BrowserTargetId,
): undefined | { after?: string } {
  if (getAppWindows().length === 0) {
    return undefined;
  }
  if (isPageInTab(opener)) {
    return {};
  }
  const chatId = chatOfTablessPage(opener);
  const chatTab = chatId === undefined ? undefined : agentChatTab(chatId);
  return chatTab && { after: chatTab.id };
}

/**
 * Gives a popup its tab right after another, behind the tab up, marked as
 * `openedBy`'s where that is a chat.
 */
function openBehindTab(
  {
    group,
    id,
    openedBy,
  }: Pick<
    NonNullable<ReturnType<typeof tabShowing>>,
    "group" | "id" | "openedBy"
  >,
  { isLoaded, tabId, url }: Parameters<PopupPlace>[0],
) {
  askTabsInMain(
    {
      args: [
        [
          {
            group,
            id: tabId,
            openedAt: Date.now(),
            ...(openedBy === undefined ? {} : { openedBy }),
            openedUrl: url,
            url,
          },
        ],
        { after: id },
      ],
      guest: {
        id: firstVisitOf(tabId),
        ...(isLoaded ? { isLoaded } : { url }),
      },
      op: "addPages",
    },
    { host: guestHostOf(group, openedBy) },
  );
}

/**
 * Closes the page an extension closed (`browser.close-page`) where no app
 * window has it in a tab to close: an agent's page with no tab, or one still
 * out of sight (`page-host.ts`). A popup's tab goes with its page, as when it
 * closes itself (`placeAgentPopups`); any other tab stays, and loads its
 * page again once a window shows it.
 */
export function closePagesNoWindowShows(): void {
  publisher.subscribe("browser.close-page", ({ targetId }) => {
    const { isHostOf } = getBrowserViewManager();
    const isInWindow = getAppWindows().some(({ webContents }) =>
      isHostOf(webContents.id, targetId),
    );
    if (!isInWindow || !isPageInTab(targetId)) {
      void closePage(targetId);
    }
  });
}

/** How long a page that was a file waits for its window to give it the tab that closes. */
const TAB_COMES_MS = 10_000;

/**
 * Closes the tab of each page an agent opened, or a page of its, that was
 * only a file to download (`browser.agent-tab-became-download`), its guest
 * with it. A popup's window may give it its tab after its file has started,
 * so a page no tab has yet is kept until one does, for a while: ended before,
 * it would be made again, blank, for the tab.
 */
export function closeTabsOfDownloads(): void {
  publisher.subscribe("browser.agent-tab-became-download", ({ targetId }) => {
    const close = () => closeTabOfPage(targetId) || isPageInTab(targetId);
    if (close()) {
      void closePage(targetId);
      return;
    }
    const end = () => {
      stop();
      clearTimeout(timer);
      void closePage(targetId);
    };
    const stop = onTabGroupsKept(() => {
      // Told while the change that gives it its tab is still being applied.
      queueMicrotask(() => {
        if (close()) {
          end();
        }
      });
    });
    const timer = setTimeout(end, TAB_COMES_MS);
  });
}
