import { type WindowTab } from "@/shared/window/window-tab";
import { useLayoutEffect, useRef } from "react";

import { type ChatNeed, NEEDS, pendingNeedOf } from "@/shared/chat-need";
import { sort, unique } from "radashi";
import { type Chat } from "./chats";
import { type ScreenNames } from "./screen-presentation";
import {
  chatOfTab,
  type GroupLayout,
  isNewChatTab,
} from "@/shared/window/tab-model";
import { matchScreen } from "@/shared/window/window-href";
import { tabTitle } from "./tab-title";
import { useWindowTabs } from "./window-tabs";

/** A group's sides as its row reads them: each side's tabs and the one in front, the left side first. */
export type RowSides = readonly [RowSide, ...RowSide[]];
type RowSide = { tabs: readonly WindowTab[]; up: WindowTab };

/** A group's layout as its row reads it; none for a group whose tabs are not in yet. */
export function rowSidesOf(layout: GroupLayout): RowSides | undefined {
  const [first, ...rest] = layout.sides.flatMap((side) => {
    const up = side.tabs.find((tab) => tab.id === side.up) ?? side.tabs[0];
    return up ? [{ tabs: side.tabs, up }] : [];
  });
  return first ? [first, ...rest] : undefined;
}

/**
 * The tab a group goes by: its first chat, else the tab held for it
 * (`useGroupLeadUpkeep`), else, with none held or that one since closed, the
 * left side's front tab. A new tab (a project's page among them) leads only
 * a group of new tabs: beside any other tab it is passed over for the first
 * tab that is not one.
 */
export function leadTabOf(
  sides: RowSides,
  held: string | undefined,
): WindowTab {
  const tabs = sides.flatMap((side) => side.tabs);
  const canLead = tabs.every(isNewChatTab)
    ? () => true
    : (tab: WindowTab) => !isNewChatTab(tab);
  return (
    tabs.find((tab) => chatOfTab(tab) !== undefined) ??
    sides[0].tabs.find((tab) => tab.id === held && canLead(tab)) ??
    [sides[0].up, ...tabs].find(canLead) ??
    sides[0].up
  );
}

/**
 * What a group is called, by the tab it goes by: the title of its sidebar
 * row, what the command menu lists it by, and what the agent names it by
 * (`ListedGroup.name`). None for a group whose tabs are not in yet.
 */
export function groupTitleOf(
  layout: GroupLayout,
  held: string | undefined,
  names: ScreenNames,
): string | undefined {
  const sides = rowSidesOf(layout);
  return sides && tabTitle(leadTabOf(sides, held), names);
}

/** The file a group goes by, whose own title its row shows; none for a group that goes by anything else. */
export function groupLeadFileOf(
  layout: GroupLayout,
  held: string | undefined,
): string | undefined {
  const sides = rowSidesOf(layout);
  const lead = sides && leadTabOf(sides, held);
  const screen = lead?.kind === "screen" ? matchScreen(lead.href) : undefined;
  return screen?.kind === "computer" ? screen.file : undefined;
}

/**
 * Holds the tab each group the window lists goes by where it has no chat
 * (`GroupOwn.lead`): the left side's front tab when the group was last left,
 * or when a window first listed it. Kept while the group is up, so picking
 * another tab in it does not rename it. A new tab held beside other tabs is
 * passed over (`leadTabOf`).
 */
export function useGroupLeadUpkeep(
  groupUp: string | undefined,
  listed: readonly string[],
) {
  const { groupOwn, layoutOf, setGroupOwn } = useWindowTabs();
  const lastUp = useRef(groupUp);
  // Before paint, so a row never shows the tab it stopped going by.
  useLayoutEffect(() => {
    const left = lastUp.current === groupUp ? undefined : lastUp.current;
    lastUp.current = groupUp;
    for (const group of listed) {
      const held = groupOwn[group]?.lead;
      const lead =
        held === undefined || group === left
          ? rowSidesOf(layoutOf(group))?.[0].up.id
          : held;
      if (lead !== undefined && lead !== held) {
        setGroupOwn(group, { lead });
      }
    }
  });
}

/** A chat with something for the person, and the tab it is in. */
export interface WaitingChat {
  chat: Chat;
  group: string;
  need: ChatNeed;
  tabId: string;
}

/**
 * The chats in these groups with something the person has yet to deal with
 * (`pendingNeedOf`), the most pressing first and each once, for the button
 * that brings the sidebar back. A chat up on screen is left out, since what
 * it has is seen, unless the user marked it unread.
 */
export function waitingChatsIn({
  chats,
  groupUp,
  groups,
}: {
  chats: readonly Chat[];
  groupUp: string | undefined;
  groups: readonly { group: string; layout: GroupLayout }[];
}): WaitingChat[] {
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  const onScreen = new Set(
    groups.flatMap(({ group, layout }) =>
      group === groupUp
        ? (rowSidesOf(layout) ?? []).map((side) => chatOfTab(side.up))
        : [],
    ),
  );
  const waiting = groups.flatMap(({ group, layout }) =>
    (rowSidesOf(layout) ?? []).flatMap((side) =>
      side.tabs.flatMap((tab): WaitingChat[] => {
        const id = chatOfTab(tab);
        const chat = id && byId.get(id);
        if (!chat || (onScreen.has(chat.id) && !chat.unreadByUser)) {
          return [];
        }
        const need = pendingNeedOf(chat);
        return need ? [{ chat, group, need, tabId: tab.id }] : [];
      }),
    ),
  );
  return unique(
    sort(waiting, ({ need }) => NEEDS.indexOf(need)),
    ({ chat }) => chat.id,
  );
}
