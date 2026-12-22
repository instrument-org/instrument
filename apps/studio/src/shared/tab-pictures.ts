import { closedSideOf, closedTabGroupOf } from "./window/closed-entry";
import { everyTabId, type WindowTabs } from "./window/tab-model";

/**
 * Whose picture one is. A tab can have two: how it last stood in the window,
 * its address row included (`tabPictureKey`), and its page alone, taken as a
 * chat works in it (`pagePictureKey`).
 */
export const groupPictureKey = (group: string) => `group:${group}`;
export const pagePictureKey = (tab: string) => `page:${tab}`;
export const tabPictureKey = (tab: string) => `tab:${tab}`;

/** Whose pictures open tabs keep: theirs, their groups' and their pages', those back and forward in a tab's history included. */
export function openPictureKeys(state: WindowTabs): string[] {
  return [
    ...state.tabs.flatMap(({ group, id }) => [
      tabPictureKey(id),
      ...(group === undefined ? [] : [groupPictureKey(group)]),
    ]),
    ...[...everyTabId(state)].map(pagePictureKey),
  ];
}

/**
 * Whose pictures a closed list's entry keeps: a whole group's, which its row
 * in Recently Closed shows, and its tabs', which come back under their own
 * ids. A tab or a side closed on its own keeps none, as nothing shows them.
 */
export function closedPictureKeys(
  entry: Parameters<typeof closedSideOf>[0],
): string[] {
  const tabs = closedSideOf(entry) ? [] : (closedTabGroupOf(entry) ?? []);
  const [first] = tabs;
  return first
    ? [
        groupPictureKey(first.group),
        ...tabs.map((tab) => tabPictureKey(tab.id)),
      ]
    : [];
}
