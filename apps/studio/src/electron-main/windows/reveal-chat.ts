import { type BrowserWindow } from "electron";
import {
  appWindowShowing,
  askWindow,
  getAppWindows,
  getNormalAppWindow,
  getNormalAppWindows,
  isOpeningForAsks,
  isPrivateWindow,
  openAppScreen,
  windowOnSpace,
} from "@/electron-main/windows/app-window";
import { type ChatId, isPrivateChat } from "@instrument-org/workspace/electron";

/**
 * Bring a chat into view from outside the app: today, a completion
 * notification the user clicked. The window that has it in a tab comes
 * forward with that tab up, on whatever Space it is, one that is not a
 * private window first; with no such window it opens as a tab group in the
 * one last in front that is not private, on macOS the one on the Space the
 * person is looking at or a new window there (`windowOnSpace`), or in the
 * app window this opens when no such window is open. A private chat opens
 * only in a private window, the one showing it or else the one last in
 * front, and nowhere once none is open.
 */
export function revealChat(id: ChatId) {
  const href = `/chats/${id}`;
  if (isPrivateChat(id)) {
    const privateWindows = getAppWindows().filter(isPrivateWindow);
    const target = appWindowShowing(href, privateWindows) ?? privateWindows[0];
    if (target !== undefined) {
      bringForward(target, href);
    }
    return;
  }
  const target =
    appWindowShowing(href, getNormalAppWindows()) ??
    appWindowShowing(href) ??
    windowOnSpace({ orNew: true }) ??
    getNormalAppWindow();
  if (!target) {
    openAppScreen(href);
    return;
  }
  bringForward(target, href);
}

function bringForward(target: BrowserWindow, href: string) {
  if (isOpeningForAsks(target)) {
    askWindow(target, { href, type: "openScreen" });
    return;
  }

  if (target.isMinimized()) {
    target.restore();
  }
  target.show();
  target.focus();
  askWindow(target, { href, type: "openScreen" });
}
