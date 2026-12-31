import type { WindowTab } from "./window-tab";

/**
 * What a closed list entry holds, read from the entry alone with no schema,
 * so main reads it before its first window as the window does. Every build
 * writes the same entries (`closeGroupTab`, `closeGroupSide`,
 * `closeTabGroup` in `tabs-model.ts`).
 */

/** How many closes the closed list keeps: enough that closing tabs one at a time does not push a closed tab group off it. */
export const MAX_RECENTLY_CLOSED = 100;

/** Entries newest first by when each closed, one never timed last, as many as the list keeps. */
export function newestFirst<T extends { closedAt?: number }>(
  entries: readonly T[],
): T[] {
  return entries
    .map((entry, at) => ({ at, entry }))
    .toSorted(
      (a, b) =>
        (b.entry.closedAt ?? Number.NEGATIVE_INFINITY) -
          (a.entry.closedAt ?? Number.NEGATIVE_INFINITY) || a.at - b.at,
    )
    .map(({ entry }) => entry)
    .slice(0, MAX_RECENTLY_CLOSED);
}

/**
 * The tab group's tab a closed entry of the window holds (`closeGroupTab`),
 * in a group; none for a closed tab of the window's own.
 */
export function closedGroupTabOf({
  groupTab,
}: {
  groupTab?: unknown;
}): (WindowTab & { group: string }) | undefined {
  return isGroupTabRecord(groupTab) ? groupTab : undefined;
}

/** The tabs of a whole group a closed entry holds (`closeTabGroup`); none for any other entry. */
export function closedTabGroupOf({
  groupTabs,
}: {
  groupTabs?: unknown;
}): (WindowTab & { group: string })[] | undefined {
  return Array.isArray(groupTabs) &&
    groupTabs.length > 0 &&
    groupTabs.every(isGroupTabRecord)
    ? groupTabs
    : undefined;
}

/** Every tab a closed entry brings back: a group's, a side's, or the lone tab; none for an entry holding no group's tabs. */
export function closedTabsOf(entry: {
  groupTab?: unknown;
  groupTabs?: unknown;
}): (WindowTab & { group: string })[] {
  const tab = closedGroupTabOf(entry);
  return closedTabGroupOf(entry) ?? (tab ? [tab] : []);
}

/**
 * One side of a group a closed entry holds (`closeGroupSide`): its group,
 * which side it was, its tabs, the place among them of the one it had up,
 * and whether it had the keyboard; none for any other entry.
 */
export function closedSideOf(entry: {
  focused?: boolean;
  groupTabs?: unknown;
  index?: number;
  side?: 0 | 1;
}):
  | undefined
  | {
      focused: boolean;
      group: string;
      side: 0 | 1;
      tabs: WindowTab[];
      up: number;
    } {
  const tabs = closedTabGroupOf(entry);
  const [first] = tabs ?? [];
  return entry.side === undefined || !tabs || !first
    ? undefined
    : {
        focused: entry.focused ?? true,
        group: first.group,
        side: entry.side,
        tabs,
        up: entry.index ?? 0,
      };
}

/**
 * The tab group a closed tab or side goes back into while a window has it
 * open; none for a whole group, which comes back as a group of its own.
 */
export function closedInGroup(
  entry: Parameters<typeof closedSideOf>[0] & { groupTab?: unknown },
): string | undefined {
  return closedSideOf(entry)?.group ?? closedGroupTabOf(entry)?.group;
}

/** Whether a kept value is a tab of a group, as `closeGroupTab` alone writes one. */
function isGroupTabRecord(
  value: unknown,
): value is WindowTab & { group: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "group" in value &&
    typeof value.group === "string" &&
    "kind" in value &&
    (value.kind === "page" || value.kind === "screen")
  );
}
