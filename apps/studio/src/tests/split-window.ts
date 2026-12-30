import { seedAppTabsAtom } from "@/client/components/window/app-tabs";
import { seedWindowTabGroupsAtom } from "@/client/components/window/open-groups";
import { seedWindowTabsAtom } from "@/client/components/window/window-tabs";
import { TabIdSchema } from "@/shared/tabs";
import { groupHref } from "@/shared/window/window-href";
import { type ChatId } from "@instrument-org/workspace/client";
import { type createStore } from "jotai";

export const GROUP = "group_a";
export const CHAT_TAB = "tab_chat";
export const LEFT_PAGE = "tab_left";
export const RIGHT_UP = "tab_right_up";
export const RIGHT_BEHIND = "tab_right_behind";
export const WINDOW_TAB = TabIdSchema.parse("window");
export const OTHER_GROUP = "group_b";
export const OTHER_UP = "tab_b_up";
export const OTHER_BEHIND = "tab_b_behind";

/** What a test changes about the window of two groups. */
export interface SplitWindow {
  /** Whether the right side is there at all. */
  isSplit?: boolean;
  /** Page tabs in no group: the pages agents opened with no tab. */
  noGroup?: { id: string; openedBy: ChatId }[];
  /** The tab the person is in, on the left. */
  up?:
    | { href: string; id: string; kind: "screen" }
    | {
        id: string;
        kind: "page";
        openedAt: number;
        openedBy?: ChatId;
        shownToPerson?: true;
      };
}

/**
 * Gives a window's store two tab groups, one on screen in two sides: the
 * person in the chat on the left with a page behind it, and a page up on the
 * right with another waiting behind it.
 */
export function seedSplitWindow(
  store: ReturnType<typeof createStore>,
  {
    isSplit = true,
    noGroup = [],
    up = { href: "/chats", id: CHAT_TAB, kind: "screen" },
  }: SplitWindow = {},
) {
  store.set(seedWindowTabGroupsAtom, [GROUP, OTHER_GROUP]);
  store.set(seedAppTabsAtom, {
    recentlyClosed: [],
    selectedId: WINDOW_TAB,
    tabs: [{ id: WINDOW_TAB, pathname: groupHref(GROUP) }],
  });
  store.set(seedWindowTabsAtom, {
    activeByGroup: { [GROUP]: up.id, [OTHER_GROUP]: OTHER_UP },
    ...(isSplit ? { besideByGroup: { [GROUP]: RIGHT_UP } } : {}),
    groups: {},
    tabs: [
      { group: GROUP, ...up },
      { group: GROUP, id: LEFT_PAGE, kind: "page", openedAt: 1 },
      ...(isSplit
        ? [RIGHT_UP, RIGHT_BEHIND].map((id, index) => ({
            group: GROUP,
            id,
            kind: "page" as const,
            openedAt: index + 2,
            side: 1 as const,
          }))
        : []),
      { group: OTHER_GROUP, id: OTHER_UP, kind: "page", openedAt: 4 },
      {
        group: OTHER_GROUP,
        id: OTHER_BEHIND,
        kind: "page",
        openedAt: 5,
        url: "https://example.com/behind",
      },
      ...noGroup.map((page) => ({
        ...page,
        kind: "page" as const,
        openedAt: 6,
      })),
    ],
  });
}
