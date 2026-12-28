import { type ChatId } from "@instrument-org/workspace/schemas";
import { type BrowserWindow, powerMonitor } from "electron";

import { createChatNotifications } from "./chat-notifications";

/**
 * The app's one record of each chat's notifications and the windows it is on
 * screen in. Apart from what shows them, which asks the workspace's host,
 * since main answers the host from here.
 */
export const chatNotifications = createChatNotifications<BrowserWindow>();

/** Whether the person has the chat in front of them: on screen in the window that has the keyboard. */
export function isChatInFront(chat: ChatId): boolean {
  return (
    powerMonitor.getSystemIdleState(1) !== "locked" &&
    chatNotifications.isOnScreen(chat, (window) => window.isFocused())
  );
}
