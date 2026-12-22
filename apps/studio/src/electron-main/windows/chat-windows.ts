import { chatOfAddress, tabGroupOfAddress } from "@/shared/tab-identity";
import { type TabsModel } from "@/shared/tabs";
import { workingTabOf } from "@/shared/working-tab";

import { stripShowing, windowListingGroup } from "./tab-showing";

/**
 * An open app window as the window a chat's asks go to is read from it
 * (`appWindowForChat`), each of what it keeps read when asked for.
 */
export interface WindowForChats<W> {
  /** Whether its page hears the command stream. */
  hears: boolean;
  /** The tab groups it lists. */
  listed: () => readonly string[];
  /** Its tabs as it keeps them. */
  strip: () => TabsModel;
  window: W;
}

/** A tab kept in a tab group, with its group's key (`keptGroupedTabs`). */
interface GroupedTab {
  group: string;
  href?: string;
  promptedAt?: number;
}

/**
 * Which window answers what a chat asks of its tabs: of `windows` (the one
 * in front first) whose page hears it, the one showing the chat, else the
 * one in front of those, else the one in front.
 */
export function windowForChatAmong<W>(
  chatId: string | undefined,
  windows: readonly WindowForChats<W>[],
  groupedTabs: () => readonly GroupedTab[],
  homeDir: string,
): W | undefined {
  const hearing = windows.filter(({ hears }) => hears);
  return (
    (chatId === undefined
      ? null
      : windowShowing(`/chats/${chatId}`, hearing, {
          groupedTabs,
          homeDir,
          windows,
        })) ??
    hearing[0]?.window ??
    windows[0]?.window
  );
}

/**
 * The window among `among` that has a screen in a tab, by its address: the
 * first with that tab up, else the first with it behind, else the first
 * with its tab group open (`appWindowShowing`).
 */
function windowShowing<W>(
  href: string,
  among: readonly WindowForChats<W>[],
  {
    groupedTabs,
    homeDir,
    windows,
  }: {
    groupedTabs: () => readonly GroupedTab[];
    homeDir: string;
    windows: readonly WindowForChats<W>[];
  },
): W | null {
  const shown = stripShowing(
    href,
    among.map(({ strip, window }) => ({ model: strip(), window })),
    homeDir,
  );
  if (shown !== null) {
    return shown;
  }
  const chat = chatOfAddress(href);
  const isListedOpen = (group: string) =>
    windows.some(({ listed }) => listed().includes(group));
  const group =
    tabGroupOfAddress(href) ??
    (chat === undefined
      ? undefined
      : workingTabOf(groupedTabs(), chat, isListedOpen)?.group);
  if (group === undefined) {
    return null;
  }
  return windowListingGroup(
    group,
    among.map(({ listed, strip, window }) => {
      const { selectedId, tabs } = strip();
      const up = tabs.find((tab) => tab.id === selectedId)?.pathname;
      return {
        listed: listed(),
        ...(up === undefined ? {} : { up: tabGroupOfAddress(up) }),
        window,
      };
    }),
  );
}

/** `read`, read once, on the first ask. */
function readOnce<T>(read: () => T): () => T {
  let value: { read: T } | undefined;
  return () => (value ??= { read: read() }).read;
}

/**
 * The window each chat's asks go to (`windowForChatAmong`), for every chat
 * whose asks go to a window other than `frontWindow`, the one a chat no
 * window shows gets. Only a chat with a tab some window keeps, in its strip
 * or in a tab group, can be shown, so those are the chats asked about.
 */
export function windowsOfChats<W>(
  windows: readonly WindowForChats<W>[],
  groupedTabs: () => readonly GroupedTab[],
  homeDir: string,
): { frontWindow: undefined | W; windowOfChat: Map<string, W> } {
  const read = windows.map((window) => ({
    ...window,
    listed: readOnce(window.listed),
    strip: readOnce(window.strip),
  }));
  const grouped = readOnce(groupedTabs);
  const frontWindow = windowForChatAmong(undefined, read, grouped, homeDir);
  const chats = new Set<string>();
  for (const { hears, strip } of read) {
    for (const { pathname } of hears ? strip().tabs : []) {
      const chat = chatOfAddress(pathname);
      if (chat !== undefined) {
        chats.add(chat);
      }
    }
  }
  for (const { href } of grouped()) {
    const chat = href === undefined ? undefined : chatOfAddress(href);
    if (chat !== undefined) {
      chats.add(chat);
    }
  }
  const windowOfChat = new Map<string, W>();
  for (const chat of chats) {
    const window = windowForChatAmong(chat, read, grouped, homeDir);
    if (window !== undefined && window !== frontWindow) {
      windowOfChat.set(chat, window);
    }
  }
  return { frontWindow, windowOfChat };
}
