import { deletedChatsAtom } from "@/client/atoms/deleted-chats";
import { type AppPlace } from "@/client/atoms/window";
import { mainKeptAtom } from "@/client/lib/kept-state";
import { freshTabId } from "@/shared/tab-actions";
import { APP_TABS_KEY } from "@/shared/kept-state";
import { type TabsModel } from "@/shared/tabs";
import { mainClient } from "@/client/rpc/main-client";
import { atom } from "jotai";
import { selectAtom } from "jotai/utils";
import { isEqual } from "radashi";

import {
  type AppTabCommand,
  applyAppTabCommand,
  freshAppTabs,
  keptTabsOf,
} from "@/shared/window/app-tab-ops";
import { withoutTabs } from "@/shared/window/closed-tabs";
import { isTabOfChat } from "@/shared/window/tab-model";
import { matchScreen } from "@/shared/window/window-href";

/** Addresses in a window of their own beside this one, each a tab, the first up. */
export function openInNewWindow(...hrefs: string[]): Promise<boolean> {
  return mainClient.window.openNew.call({
    tabs: hrefs.map((pathname) => ({ id: freshTabId(), pathname })),
  });
}

/** `now`, made of `was`'s own objects wherever the two say the same: main's word arrives as fresh copies. */
function sharingWith(was: TabsModel, now: TabsModel): TabsModel {
  if (isEqual(was, now)) {
    return was;
  }
  const before = new Map(was.tabs.map((tab) => [tab.id, tab]));
  const tabs = now.tabs.map((tab) => {
    const same = before.get(tab.id);
    return same !== undefined && isEqual(same, tab) ? same : tab;
  });
  return {
    ...now,
    recentlyClosed: isEqual(was.recentlyClosed, now.recentlyClosed)
      ? was.recentlyClosed
      : now.recentlyClosed,
    tabs:
      tabs.length === was.tabs.length &&
      tabs.every((tab, at) => tab === was.tabs[at])
        ? was.tabs
        : tabs,
  };
}

const appTabs = mainKeptAtom<TabsModel, AppTabCommand>(
  APP_TABS_KEY,
  freshAppTabs(freshTabId()),
  { apply: applyAppTabCommand, read: keptTabsOf, share: sharingWith },
);

/**
 * The window's tabs, across its bar: each one a chat, a folder or file, the
 * apps or an app, kept across launches with each tab's own history, and the
 * window's closed list. Main is their one writer: a change is asked of it
 * by name (`appTabCommand`) and shown here at once. Where none are kept the
 * window opens on one tab at the inbox, as main seeds a window with none.
 */
export const appTabsAtom = appTabs.atom;

const closedListAtom = selectAtom(appTabsAtom, (model) => model.recentlyClosed);

/**
 * The window's closed list alone, without the tabs of deleted chats, which
 * would come back on nothing. The same array until something closes or comes
 * back, so what lists it leaves a tab's walk to another address be.
 */
export const recentlyClosedAtom = atom((get) => {
  const closed = get(closedListAtom);
  const deleted = get(deletedChatsAtom);
  return deleted.size === 0
    ? closed
    : closed.flatMap(
        (entry) =>
          withoutTabs(entry, (tab) =>
            [...deleted.keys()].some((chat) => isTabOfChat(tab, chat)),
          ) ?? [],
      );
});

/**
 * The window's tabs set whole, as a test starts from them: nothing a window does, which asks main one named change at a time.
 *
 * @testonly
 */
export const seedAppTabsAtom = appTabs.seed;

/**
 * The tab group an app tab's address stands on: the group it names, and
 * none for everything else. A chat's or a draft's address names no group: it asks
 * for the group with that chat or draft in it (`useTabGroupUpkeep`).
 */
export function groupOfHref(href: string): string | undefined {
  const screen = matchScreen(href);
  switch (screen.kind) {
    case "group": {
      return screen.group;
    }
    case "activity":
    case "app":
    case "apps":
    case "bookmarks":
    case "browser":
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "chats":
    case "computer":
    case "context":
    case "debug":
    case "extensions":
    case "help":
    case "inbox":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "settings":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return undefined;
    }
  }
}

/** Whether an address is the chat: the inbox alone, or beside a chat. */
export function isChatHref(href: string): boolean {
  switch (matchScreen(href).kind) {
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "group":
    case "inbox": {
      return true;
    }
    case "activity":
    case "app":
    case "apps":
    case "bookmarks":
    case "browser":
    case "chats":
    case "computer":
    case "context":
    case "debug":
    case "extensions":
    case "help":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "settings":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return false;
    }
  }
}

/** The place of the rail an address is in, for lighting it; none for a screen outside them. */
export function placeOfHref(href: string): AppPlace | undefined {
  if (isChatHref(href)) {
    return "chat";
  }
  switch (matchScreen(href).kind) {
    case "computer": {
      return "files";
    }
    case "browser": {
      return "browser";
    }
    case "app":
    case "apps": {
      return "apps";
    }
    case "activity":
    case "bookmarks":
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "chats":
    case "context":
    case "debug":
    case "extensions":
    case "group":
    case "help":
    case "inbox":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "settings":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return undefined;
    }
  }
}
