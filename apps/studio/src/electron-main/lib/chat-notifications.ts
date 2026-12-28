import { type ChatId } from "@instrument-org/workspace/electron";

interface Shown {
  close: () => void;
  /** Put up over the app itself, where the chat may be on screen already. */
  overApp: boolean;
  /** About a scheduled run, which the chat's next run's takes the place of. */
  run: boolean;
}

/**
 * The notifications in the system's list, by the chat each is about, and
 * the chats each window has on screen. A chat's notifications go once it is
 * on screen in the window that has the keyboard: a chat in a window beside
 * the one the person works in, or beside another app, has not been come to.
 * One put up while the app was in front, which the person asked for in
 * Settings, stays until they answer it: its chat may be on screen already.
 * A scheduled run's takes the place of the chat's earlier run's, so a chat
 * that runs every hour shows its latest run once rather than a stack.
 */
export function createChatNotifications<Window>() {
  const shown = new Map<ChatId, Set<Shown>>();
  const onScreen = new Map<Window, Set<ChatId>>();
  const closeSeen = (chat: ChatId) => {
    for (const one of shown.get(chat) ?? []) {
      if (!one.overApp) {
        one.close();
        shown.get(chat)?.delete(one);
      }
    }
    if (shown.get(chat)?.size === 0) {
      shown.delete(chat);
    }
  };
  return {
    /** Adds a notification, and answers with what takes it back out. */
    add: (
      chat: ChatId,
      {
        close,
        overApp,
        run = false,
      }: { close: () => void; overApp: boolean; run?: boolean },
    ) => {
      const one: Shown = { close, overApp, run };
      const ofChat = shown.get(chat) ?? new Set();
      if (run) {
        for (const earlier of ofChat) {
          if (earlier.run) {
            earlier.close();
            ofChat.delete(earlier);
          }
        }
      }
      shown.set(chat, ofChat.add(one));
      return () => {
        ofChat.delete(one);
        if (ofChat.size === 0 && shown.get(chat) === ofChat) {
          shown.delete(chat);
        }
      };
    },
    /** Notes a chat coming on screen in a window or leaving it. */
    chatOnScreen: (
      window: Window,
      chat: ChatId,
      { focused, up }: { focused: boolean; up: boolean },
    ) => {
      const ofWindow = onScreen.get(window) ?? new Set();
      if (up) {
        onScreen.set(window, ofWindow.add(chat));
        if (focused) {
          closeSeen(chat);
        }
        return;
      }
      ofWindow.delete(chat);
      if (ofWindow.size === 0) {
        onScreen.delete(window);
      }
    },
    /** Whether a window this holds for has the chat on screen. */
    isOnScreen: (chat: ChatId, holds: (window: Window) => boolean) =>
      [...onScreen].some(([window, chats]) => chats.has(chat) && holds(window)),
    windowClosed: (window: Window) => {
      onScreen.delete(window);
    },
    windowFocused: (window: Window) => {
      for (const chat of onScreen.get(window) ?? []) {
        closeSeen(chat);
      }
    },
  };
}
