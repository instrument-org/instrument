import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { loadWindowURL } from "@/electron-main/lib/load-window-url";
import { quitsWithLastWindow } from "@/electron-main/lib/quit";
import { pageHostURL } from "@/electron-main/lib/urls";
import { publisher } from "@/electron-main/rpc/publisher";
import { getAppWindows } from "@/electron-main/windows/app-window";
import { pageHostOptions } from "@/electron-main/windows/app-window-options";
import { windowsMayOpen } from "@/electron-main/windows/launch";
import { BrowserWindow } from "electron";

/** How long the window out of sight stays with no pages before it closes. */
const IDLE_CLOSE_MS = 30_000;

let host: BrowserWindow | null = null;
let idleClose: NodeJS.Timeout | undefined;

/**
 * Mounts the pages an agent opens while no app window is open (macOS, where
 * the app runs on with none) in a window out of sight, made when the first
 * such page needs one, and those of a tab group only a window closed to come
 * back lists, open windows or none (`pageHostId`). Its pages are ordinary
 * tabs in their chat's tab group: the first window to show one takes it
 * (`moveTarget`), with its history, and the window closes once it has had no
 * pages for a while.
 */
export function servePageHost() {
  getBrowserViewManager().whenNoHost(openPageHost);
  void (async () => {
    for await (const _ of publisher.subscribe("browser.targets-changed")) {
      closeWhenIdle();
    }
  })();
}

function openPageHost() {
  if (
    quitsWithLastWindow ||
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
 * do for a while. Outside macOS the last app window's close quits, closing
 * this one too. Undefined while no window may open yet.
 */
export function pageHostId(): number | undefined {
  if (!windowsMayOpen()) {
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
