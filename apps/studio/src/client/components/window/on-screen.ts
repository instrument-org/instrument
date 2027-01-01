import { type OnScreen } from "@/shared/problem-reports";

import { groupLayoutOf, type WindowTabs } from "@/shared/window/tab-model";
import { type Screen, matchScreen } from "@/shared/window/window-href";

/**
 * A screen by its kind as feedback names it: the app's own word for it, and
 * the part of Settings shown, never a name the person gave or a path.
 */
export function screenKindOf(screen: Screen): string {
  switch (screen.kind) {
    case "chat":
    case "chatLink":
    case "chatOfSession": {
      return "chat";
    }
    case "computer": {
      return screen.file === undefined ? "folder" : "file";
    }
    case "inbox": {
      return screen.project === undefined ? "new-chat" : "project";
    }
    case "settings": {
      return screen.section === undefined
        ? "settings"
        : `settings/${screen.section}`;
    }
    case "activity":
    case "app":
    case "apps":
    case "bookmarks":
    case "browser":
    case "chats":
    case "context":
    case "debug":
    case "extensions":
    case "group":
    case "help":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return screen.kind.replaceAll(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    }
  }
}

/** What a tab group shows, side by side, as feedback names it. */
export function onScreenOf(state: WindowTabs, group: string): OnScreen {
  const layout = groupLayoutOf(state, group);
  const sides = layout.sides.map((side) => {
    const up = state.tabs.find((tab) => tab.id === side.up);
    if (up === undefined) {
      return "empty";
    }
    return up.kind === "page" ? "page" : screenKindOf(matchScreen(up.href));
  });
  return sides.length === 2
    ? { focused: layout.focused === 1 ? "right" : "left", sides }
    : { sides };
}
