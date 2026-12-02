import { type SidebarPlace } from "@/shared/tabs";

/**
 * Every change asked of the tab groups a window lists (`TAB_GROUPS_KEY`), by
 * name, as `app-tab-ops.ts` does for its own tabs: main is the one writer
 * of the list and applies each change after whatever came before it, a
 * change of main's own included. Null is a window that has kept no list.
 */

type Listed = null | readonly string[];

/**
 * A window's groups with one more: at the top, under New, unless it has it
 * already, or at a place, where it moves to when it is listed already. A
 * place names groups the list has, so it holds whatever else the list keeps
 * that the sidebar does not show; one naming none it has is the top.
 */
export function listedWith(
  list: Listed,
  group: string,
  place?: SidebarPlace,
): string[] {
  const listed = list ?? [];
  if (place === undefined) {
    return listed.includes(group) ? [...listed] : [group, ...listed];
  }
  const rest = listed.filter((entry) => entry !== group);
  const before = place.before === undefined ? -1 : rest.indexOf(place.before);
  if (before !== -1) {
    return rest.toSpliced(before, 0, group);
  }
  const after = place.after === undefined ? -1 : rest.indexOf(place.after);
  return rest.toSpliced(after + 1, 0, group);
}

/** A window's groups without one. */
export function listedWithout(list: Listed, group: string): string[] {
  return (list ?? []).filter((entry) => entry !== group);
}

export const TAB_GROUP_LIST_OPS = {
  /** One group listed, at the top or at a place (`listedWith`). */
  listGroup: (
    list: Listed,
    { group, place }: { group: string; place?: SidebarPlace },
  ): Listed => listedWith(list, group, place),
  /** Groups listed after the rest, the ones listed already left where they are. */
  listGroupsLast: (list: Listed, { groups }: { groups: string[] }): Listed => {
    const listed = list ?? [];
    const added = groups.filter(
      (group, at) => !listed.includes(group) && groups.indexOf(group) === at,
    );
    return added.length === 0 && list !== null ? list : [...listed, ...added];
  },
  /** No group listed: a window that has kept no list starts from none (`startTabGroupsFromZero`). */
  startOver: (list: Listed, _: null): Listed =>
    list !== null && list.length === 0 ? list : [],
  /** Groups off the list. */
  unlistGroups: (list: Listed, { groups }: { groups: string[] }): Listed =>
    list === null || !list.some((group) => groups.includes(group))
      ? list
      : list.filter((group) => !groups.includes(group)),
} satisfies Record<string, (list: Listed, arg: never) => Listed>;

export type TabGroupListOp = keyof typeof TAB_GROUP_LIST_OPS;

/** One change to a window's list of groups, as it is asked for and sent. */
export interface TabGroupListCommand {
  arg: unknown;
  op: TabGroupListOp;
}

/** A change by its name and what it is handed, checked together where it is asked for. */
export function tabGroupListCommand<K extends TabGroupListOp>(
  op: K,
  arg: Parameters<(typeof TAB_GROUP_LIST_OPS)[K]>[1],
): TabGroupListCommand {
  return { arg, op };
}

export function isTabGroupListOp(op: string): op is TabGroupListOp {
  return Object.hasOwn(TAB_GROUP_LIST_OPS, op);
}

/** A window's list after one change. */
export function applyTabGroupListCommand(
  list: Listed,
  command: TabGroupListCommand,
): Listed {
  // A command read off a wire can no longer be shown to pair its name with
  // what it is handed.
  const change = TAB_GROUP_LIST_OPS[command.op] as (
    list: Listed,
    arg: unknown,
  ) => Listed;
  return change(list, command.arg);
}
