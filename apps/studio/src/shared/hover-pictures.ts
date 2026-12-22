import { APP_PROTOCOL } from "@instrument-org/shared";

import { closedSideOf, closedTabGroupOf } from "./window/closed-entry";

/** Where a tab's or a group's hover picture is served (`hover-pictures.ts` in the main process). */
export const HOVER_PICTURE_HOST = "hover-picture";

/**
 * A kept picture's file name: whose it is, what it shows and when it was
 * taken, so a name is never served with other bytes. What the host serves,
 * and nothing else.
 */
export const HOVER_PICTURE_NAME_PATTERN =
  /^([0-9a-f]+)\.([0-9a-f]+)\.(\d+)\.jpg$/;

export function hoverPictureUrl(file: string): string {
  return `${APP_PROTOCOL}://${HOVER_PICTURE_HOST}/${file}`;
}

export const groupPictureKey = (group: string) => `group:${group}`;
export const tabPictureKey = (tab: string) => `tab:${tab}`;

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
