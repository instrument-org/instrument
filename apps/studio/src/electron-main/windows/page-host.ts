import { originOf } from "@/shared/window/window-tab";
import { titleAtNavigation } from "@/shared/window/tab-model";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { guardNavigation } from "@/electron-main/lib/guard-navigation";
import { loadWindowURL } from "@/electron-main/lib/load-window-url";
import { isQuitApproved, quitsWithLastWindow } from "@/electron-main/lib/quit";
import { pageHostURL } from "@/electron-main/lib/urls";
import { mayRunInBackground } from "@/electron-main/tray/keeps-running";
import { publisher } from "@/electron-main/rpc/publisher";
import { getAppWindows } from "@/electron-main/windows/app-window";
import { keptGroupedTabs } from "@/electron-main/stores/workspace/kept-state";
import { askTabsInMain } from "@/electron-main/stores/workspace/serve-tab-asks";
import { followAppZoom } from "@/electron-main/windows/app-zoom";
import { pageHostOptions } from "@/electron-main/windows/app-window-options";
import { windowsMayOpen } from "@/electron-main/windows/launch";
import { BrowserWindow } from "electron";

/** How long the window out of sight stays with no pages before it closes. */
const IDLE_CLOSE_MS = 30_000;

/**
 * How long every page in the window out of sight may stay asleep before
 * they are unloaded, their tabs kept to load again where a window shows them.
 */
const RECLAIM_MS = 30 * 60_000;

let host: BrowserWindow | null = null;
let idleClose: NodeJS.Timeout | undefined;
let reclaim: NodeJS.Timeout | undefined;

/**
 * Mounts the pages an agent opens while no app window is open (macOS, and
 * elsewhere while the tray icon is up, where the app runs on with none) in a
 * window out of sight, made when the first such page needs one, and those of a tab group only a window closed to come
 * back lists, open windows or none (`pageHostId`). Its pages are ordinary
 * tabs in their chat's tab group: the first window to show one takes it
 * (`moveTarget`), with its history, and the window closes once it has had no
 * pages for a while. While a page is there, main keeps its tab's address
 * and title as a window showing it would (`keepTabCurrent`). Once every page
 * there has slept for half an hour, they are unloaded (`reclaimWhenAsleep`).
 * None is made while the app quits.
 */
export function servePageHost() {
  getBrowserViewManager().whenNoHost(openPageHost);
  getBrowserViewManager().whenHiddenPageChanges(keepTabCurrent);
  void (async () => {
    for await (const _ of publisher.subscribe("browser.targets-changed")) {
      closeWhenIdle();
      reclaimWhenAsleep();
    }
  })();
}

/**
 * A page out of sight that went somewhere or took a title, kept in its tab
 * as a window drawing it keeps it: gone to a new address, what was ahead of
 * the tab is dropped (`pageNavigated`), and the title is the guest's unless
 * a new document has none yet (`titleAtNavigation`); on another site it
 * lets go of the last one's icon.
 */
function keepTabCurrent({
  isNewDocument,
  targetId,
  title,
  url,
}: {
  isNewDocument?: boolean;
  targetId: string;
  title: string;
  url: string;
}) {
  const tab = keptGroupedTabs().find(
    (each) => each.id === targetId && each.href === undefined,
  );
  if (tab === undefined || url === "" || url === "about:blank") {
    return;
  }
  if (isNewDocument === undefined) {
    if (title) {
      askTabsInMain({ args: [tab.id, { title }], op: "patchPage" });
    }
    return;
  }
  const was = tab.url;
  if (url !== was) {
    askTabsInMain({ args: [tab.id], op: "pageNavigated" });
  }
  askTabsInMain({
    args: [
      tab.id,
      {
        title: titleAtNavigation({
          guestTitle: title,
          isNewDocument,
          url,
          was,
        }),
        url,
        ...(originOf(was) === originOf(url) && was?.startsWith("http")
          ? {}
          : { favicon: undefined }),
      },
    ],
    op: "patchPage",
  });
}

function openPageHost() {
  if (
    quitsWithLastWindow() ||
    isQuitApproved() ||
    !windowsMayOpen() ||
    getAppWindows().length > 0 ||
    (host !== null && !host.isDestroyed())
  ) {
    return;
  }
  makePageHost();
}

/**
 * The web contents of the window out of sight, made if there is none, for a
 * page of a tab group only a window closed to come back lists: the page
 * waits there for a window to show the group, which an open window may not
 * do for a while. Where the last app window's close quits, this one closes
 * too. Undefined while no window may open yet.
 */
export function pageHostId(): number | undefined {
  if (!windowsMayOpen() || isQuitApproved()) {
    return undefined;
  }
  const open = host !== null && !host.isDestroyed() ? host : makePageHost();
  return open.webContents.id;
}

function makePageHost() {
  const window = new BrowserWindow(pageHostOptions());
  host = window;
  window.on("closed", () => {
    if (host === window) {
      host = null;
    }
  });
  // Its page is the app's, with the preload's routes to main: it opens no
  // other window and goes nowhere else.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  guardNavigation(window.webContents);
  followAppZoom(window);
  getBrowserViewManager().bindHost(window.webContents, { isHidden: true });
  loadWindowURL(window.webContents, pageHostURL());
  // Made for a page that may yet not come.
  closeWhenIdle();
  return window;
}

function closeWhenIdle() {
  const open = host;
  if (open === null || open.isDestroyed()) {
    return;
  }
  const hasPages =
    getBrowserViewManager().getTargets(open.webContents.id).length > 0;
  if (hasPages) {
    clearTimeout(idleClose);
    idleClose = undefined;
    return;
  }
  idleClose ??= setTimeout(() => {
    idleClose = undefined;
    if (
      host === open &&
      !open.isDestroyed() &&
      getBrowserViewManager().getTargets(open.webContents.id).length === 0
    ) {
      open.destroy();
    }
  }, IDLE_CLOSE_MS);
}

/**
 * Unloads the pages in the window out of sight once every one has been asleep
 * for {@link RECLAIM_MS}: a page an agent left there costs its memory until a
 * window shows it, and nothing there is seen. A page that wakes (an agent's
 * command) starts the wait again. Each tab keeps its address and history,
 * and its page loads again when a window shows it, as after any discard.
 * Only where the app may run in the background, which leaves pages there long.
 */
function reclaimWhenAsleep() {
  if (!mayRunInBackground()) {
    return;
  }
  const open = host;
  const targets =
    open === null || open.isDestroyed()
      ? []
      : getBrowserViewManager().getTargets(open.webContents.id);
  if (targets.length === 0 || targets.some((target) => !target.asleep)) {
    clearTimeout(reclaim);
    reclaim = undefined;
    return;
  }
  reclaim ??= setTimeout(() => {
    reclaim = undefined;
    if (open === null || host !== open || open.isDestroyed()) {
      return;
    }
    const manager = getBrowserViewManager();
    const asleep = manager.getTargets(open.webContents.id);
    if (asleep.some((target) => !target.asleep)) {
      return;
    }
    for (const target of asleep) {
      void manager.browser.discardTarget(target.id);
    }
  }, RECLAIM_MS);
}
