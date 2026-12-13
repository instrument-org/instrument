import {
  appWindowShowing,
  askWindow,
  isOpeningForAsks,
  openAppScreen,
  windowOnSpace,
} from "@/electron-main/windows/app-window";
import { getForegroundWindow } from "@/electron-main/windows/foreground";
import { type ChatId } from "@instrument-org/workspace/electron";

/**
 * Bring a chat into view from outside the app: today, a completion
 * notification the user clicked. The window that has it in a tab comes
 * forward with that tab up, on whatever Space it is; with no such window it
 * opens as a tab group in the one last in front, on macOS the one on the
 * Space the person is looking at or a new window there (`windowOnSpace`),
 * or in the app window this opens when every window was closed.
 */
export function revealChat(id: ChatId) {
  const href = `/chats/${id}`;
  const target =
    appWindowShowing(href) ??
    windowOnSpace({ orNew: true }) ??
    getForegroundWindow();
  if (!target) {
    openAppScreen(href);
    return;
  }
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
