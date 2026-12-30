import { type WindowTabs } from "@/shared/window/tab-model";
import { atom } from "jotai";
import { max } from "radashi";

/**
 * The groups this window made to show the person something: a link, a file, a
 * chat from a notification, a page or a chat asked for, a group brought back.
 * Not one made empty, nor one made of tabs that were open. Back from the
 * start of such a group's one tab closes the group, as Back closes a tab a
 * link opened (`groupToStepBackTo`).
 */
export const openedGroupsAtom = atom<ReadonlySet<string>>(new Set<string>());

/** A group brought up at tabs of it by anything but the person's own switch to it: a link, a file, a notification, a pick by name. */
interface GroupArrival {
  /** When the group was up before (`GroupOwn.shownAt`), which it keeps once the person is taken back. */
  shownAt: number | undefined;
  /** The tabs it came up at, and those that came up over or were opened from them. */
  tabs: readonly string[];
}

/**
 * This window's group arrivals, by group. Closing the last of a group's
 * tabs here goes back to the group up before (`useGroupArrivals`). One ends
 * as the person goes to another tab of the group, and all of them as the
 * person goes to another group.
 */
export const groupArrivalsAtom = atom<Readonly<Record<string, GroupArrival>>>(
  {},
);

/** The one of `groups` that was up last (`GroupOwn.shownAt`), or none when none has ever been up. */
export function groupLastUp(
  own: WindowTabs["groups"],
  groups: readonly string[],
): string | undefined {
  const shown = groups.filter((group) => own?.[group]?.shownAt !== undefined);
  return max(shown, (group) => own?.[group]?.shownAt ?? 0) ?? undefined;
}

/** When a group that comes up at `now` came up (`GroupOwn.shownAt`): past every other, so two that come up in one millisecond have an order. */
export function shownAfterAll(own: WindowTabs["groups"], now: number): number {
  return Math.max(
    now,
    ...Object.values(own ?? {}).map(({ shownAt }) => (shownAt ?? 0) + 1),
  );
}

/**
 * The group Back from the start of `tab` goes to by closing the tab's group:
 * the one up last before it, for a group made to show the person something
 * (`opened`) while the tab is its only one.
 */
export function groupToStepBackTo(
  tab: undefined | { group?: string; id: string },
  {
    listed,
    opened,
    state,
  }: {
    listed: readonly string[];
    opened: ReadonlySet<string>;
    state: Pick<WindowTabs, "groups"> & {
      tabs: readonly { group?: string; id: string }[];
    };
  },
): string | undefined {
  if (
    tab?.group === undefined ||
    !opened.has(tab.group) ||
    state.tabs.some((each) => each.group === tab.group && each.id !== tab.id)
  ) {
    return undefined;
  }
  return groupLastUp(
    state.groups,
    listed.filter((group) => group !== tab.group),
  );
}
