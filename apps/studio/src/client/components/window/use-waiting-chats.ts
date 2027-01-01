import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { chatListOptions } from "./chat-list-query";
import { type WaitingChat, waitingChatsIn } from "./group-leads";
import { inSidebarOrder, useOpenGroups } from "./tab-groups";
import { groupOnScreenAtom, useWindowTabs } from "./window-tabs";

/** The chats in this window's tab groups with something for the person (`waitingChatsIn`), in the sidebar's order within each kind. */
export function useWaitingChats(): WaitingChat[] {
  const { open } = useOpenGroups();
  const { layoutOf } = useWindowTabs();
  const groupUp = useAtomValue(groupOnScreenAtom);
  const { data: chats = [] } = useQuery(chatListOptions());
  return waitingChatsIn({
    chats,
    groupUp,
    groups: inSidebarOrder(open).map(({ group }) => ({
      group,
      layout: layoutOf(group),
    })),
  });
}
