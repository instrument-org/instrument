import { useLayoutEffect } from "react";

import { type GroupOwn, chatOfTab } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { useWindowTabs } from "./window-tabs";

/**
 * The groups whose name stood for a draft (`GroupOwn.namedForDraft`) that
 * show a chat: the draft's own once it starts, or another opened beside the
 * draft, whose row would otherwise wear the draft's name.
 */
export function groupsPastTheirDraft(
  groupOwn: Readonly<Record<string, GroupOwn>>,
  tabs: readonly WindowTab[],
): string[] {
  return Object.entries(groupOwn).flatMap(([group, own]) => {
    if (own.namedForDraft === undefined) {
      return [];
    }
    return tabs.some(
      (tab) => tab.group === group && chatOfTab(tab) !== undefined,
    )
      ? [group]
      : [];
  });
}

/**
 * Takes off the name a group had for its draft once it shows a chat, so its
 * row goes by the chat: its title, its last reply, its work under way.
 */
export function useDraftNameUpkeep() {
  const { allTabs, groupOwn, setGroupOwn } = useWindowTabs();
  // Before paint, so the row never shows the name over the chat.
  useLayoutEffect(() => {
    for (const group of groupsPastTheirDraft(groupOwn, allTabs)) {
      setGroupOwn(group, { name: undefined, namedForDraft: undefined });
    }
  });
}
