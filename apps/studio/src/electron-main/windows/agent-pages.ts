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
} from "@/electron-main/windows/agent-tab-asks";
import { hostWindowForGroup } from "@/electron-main/windows/app-window";
import { firstVisitOf } from "@/shared/window/tab-history";
import {
  AbsolutePathSchema,
  type BrowserTargetId,
  browserTargetOf,
  loadInNewTab,
  NO_PAGE_OPENED,
  onFirstAddress,
  type StoreId,
  whyNoPage,
} from "@instrument-org/workspace/electron";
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
 * The pages agents work in with no tab in the window (`WorkspaceConfig.pages`),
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

/** Has what an agent's page with no tab opens go where `tablessPopupPlace` puts it. */
export function placeTablessPopups(): void {
  getBrowserViewManager().whenTablessPageOpens(tablessPopupPlace);
}

/**
 * Where what a page with no tab opens goes: behind its chat's tab, where the
 * chat has one in a tab group, and else kept with no tab, as the page that
 * opened it is. It is that page's session's from the start, and the session
 * is told of it. Undefined for a page a tab shows, or no agent's, whose
 * popup its window places.
 */
function tablessPopupPlace(opener: BrowserTargetId): PopupPlace | undefined {
  const session = sessionOfPage(opener);
  const chatId =
    session?.by?.chatId ??
    tablessPages.list().find(({ targetId }) => targetId === opener)?.chatId;
  if (chatId === undefined || isPageInTab(opener)) {
    return undefined;
  }
  return ({ isLoaded, tabId, url }) => {
    const guest = {
      id: firstVisitOf(tabId),
      ...(isLoaded ? { isLoaded } : { url }),
    };
    const chatTab = agentChatTab(chatId);
    if (chatTab === undefined) {
      if (!isLoaded) {
        makeTabGuest(guest, hostWindowForGroup(undefined, chatId));
      }
      keepTablessPage({ chatId, tabId, url });
    } else {
      askTabsInMain(
        {
          args: [
            [
              {
                group: chatTab.group,
                id: tabId,
                openedAt: Date.now(),
                openedBy: chatId,
                openedUrl: url,
                url,
              },
            ],
            { after: chatTab.id },
          ],
          guest,
          op: "addPages",
        },
        { host: guestHostOf(chatTab.group, chatId) },
      );
    }
    notePageOpenedTab(opener, {
      ...(chatTab === undefined ? { noTab: true as const } : {}),
      tabId,
      url,
    });
  };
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
