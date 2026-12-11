import { useLayoutEffect } from "react";

import { type GroupOwn, chatOfTab, draftOfTab } from "./tab-model";
import { type WindowTab } from "@/client/atoms/window";
import { useWindowTabs } from "./window-tabs";

/**
 * The groups whose name stood for a draft (`GroupOwn.namedForDraft`) whose
 * chat has started: none of its tabs shows the draft any more, and one
 * shows a chat.
 */
export function groupsPastTheirDraft(
  groupOwn: Readonly<Record<string, GroupOwn>>,
  tabs: readonly WindowTab[],
): string[] {
  return Object.entries(groupOwn).flatMap(([group, own]) => {
    if (own.namedForDraft === undefined) {
      return [];
    }
    const inGroup = tabs.filter((tab) => tab.group === group);
    return inGroup.some((tab) => chatOfTab(tab) !== undefined) &&
      !inGroup.some((tab) => draftOfTab(tab) === own.namedForDraft)
      ? [group]
      : [];
  });
}

/**
 * Takes off the name a group had for its draft once the draft's chat has
 * started, so its row goes by the chat: its title, its last reply, its
 * work under way.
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
