import { mainKeptAtom } from "@/client/lib/kept-state";
import { mainClient } from "@/client/rpc/main-client";
import { keptTabGroupsOf, TAB_GROUPS_KEY } from "@/shared/kept-state";
import { safe } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { isEqual } from "radashi";
import { useEffect } from "react";

import {
  applyTabGroupListCommand,
  type TabGroupListCommand,
} from "@/shared/window/tab-group-list-ops";

/**
 * The tab groups this window has open, in its own order, by their keys. Null
 * for a window that has kept none yet, which opens none of the chats there
 * are (`startTabGroupsFromZero`).
 */
const windowTabGroups = mainKeptAtom<
  null | readonly string[],
  TabGroupListCommand
>(TAB_GROUPS_KEY, null, {
  apply: applyTabGroupListCommand,
  read: (value) => keptTabGroupsOf(value) ?? null,
  share: (was, now) => (isEqual(was, now) ? was : now),
});

/** The tab groups this window has open. Main is their one writer: a change is asked of it by name (`tabGroupListCommand`) and shown here at once. */
export const windowTabGroupsAtom = windowTabGroups.atom;

/**
 * The list set whole, as a test starts from it: nothing a window does.
 *
 * @testonly
 */
export const seedWindowTabGroupsAtom = windowTabGroups.seed;

/** The tab groups the other open windows have open, as main last said; undefined until it first answers. */
const groupsElsewhereAtom = atom<readonly string[] | undefined>(undefined);

/**
 * The tab groups the other open windows have open; undefined until main
 * first answers. The window's sidebar asks, which keeps `useIsGroupOpen` up.
 */
export function useTabGroupsElsewhere(): readonly string[] | undefined {
  const { data } = useQuery({
    ...mainClient.window.live.tabGroupsElsewhere.experimental_liveOptions(),
    select: (windows) => windows.flat(),
  });
  const setElsewhere = useSetAtom(groupsElsewhereAtom);
  useEffect(() => {
    setElsewhere(data);
  }, [data, setElsewhere]);
  return data;
}

/** The tab groups the other open windows have open, each window's by itself; undefined until main first answers. */
export function useTabGroupsByOtherWindow():
  | readonly (readonly string[])[]
  | undefined {
  return useQuery(
    mainClient.window.live.tabGroupsElsewhere.experimental_liveOptions(),
  ).data;
}

/** Brings forward another open window with any of these tab groups open, as it stands: the one last in front. */
export function bringForwardOtherWindow(groups: ReadonlySet<string>) {
  void safe(mainClient.window.bringForwardOther.call({ groups: [...groups] }));
}

/** Whether an open window lists a group: this one, or another as main last said. */
export function useIsGroupOpen(): (group: string) => boolean {
  const here = useAtomValue(windowTabGroupsAtom);
  const elsewhere = useAtomValue(groupsElsewhereAtom);
  return (group) =>
    here?.includes(group) === true || elsewhere?.includes(group) === true;
}
