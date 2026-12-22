import { chatOfTab, tabsIn, type WindowTabs } from "@/shared/window/tab-model";
import { type ChatId } from "@instrument-org/workspace/client";
import { useStore } from "jotai";

import { type Chat } from "./chats";
import { chatsStoppedByClose } from "./close-stops";
import { windowTabGroupsAtom } from "./open-groups";
import { useShell } from "./shell-context";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/**
 * What closes when a chat is archived from a list: the chat's own tabs, and
 * a group whole where the chat is all it has. Every other tab stays, and so
 * does a group of the chat alone that is on screen or pinned, where the chat
 * shows as archived.
 */
export function closedWithChat(
  state: WindowTabs,
  chat: ChatId,
  { open, onScreen }: { onScreen: string | undefined; open: readonly string[] },
): { groups: string[]; tabs: string[] } {
  const groups: string[] = [];
  const tabs: string[] = [];
  for (const group of open) {
    const all = tabsIn(state, group);
    const own = all.filter((tab) => chatOfTab(tab) === chat);
    if (own.length < all.length) {
      tabs.push(...own.map((tab) => tab.id));
    } else if (
      own.length > 0 &&
      group !== onScreen &&
      state.groups?.[group]?.pinned !== true
    ) {
      groups.push(group);
    }
  }
  return { groups, tabs };
}

/**
 * Closes what goes with a chat archived from a list (`closedWithChat`), onto
 * the window's closed list. A chat whose close would stop it keeps its tabs,
 * so archiving never asks to stop one.
 */
export function useCloseArchivedChat(): (chat: Chat) => void {
  const shell = useShell();
  const store = useStore();
  return (chat) => {
    const state = store.get(windowTabsAtom);
    const own = state.tabs.filter((tab) => chatOfTab(tab) === chat.id);
    if (chatsStoppedByClose(own, [chat]).length > 0) {
      return;
    }
    const { groups, tabs } = closedWithChat(state, chat.id, {
      onScreen: store.get(groupOnScreenAtom),
      open: store.get(windowTabGroupsAtom) ?? [],
    });
    for (const tab of tabs) {
      shell.requestClose(tab);
    }
    for (const group of groups) {
      shell.closeGroup(group);
    }
  };
}
