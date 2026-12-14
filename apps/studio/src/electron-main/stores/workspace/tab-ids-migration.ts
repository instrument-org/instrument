/**
 * The one-time move of the kept tabs from the keys earlier builds wrote,
 * where a tab's `id` was its current visit's, to the keys where a tab has an
 * id of its own (`docs/plans/tab-identity.md`).
 *
 * Each tab takes as its id the one agents already named it by (`agentId`
 * where it had one, else its id), so an id written into a chat before the
 * move names the same tab after it, and keeps its old id as its visit's
 * (`visitId`) where the two differ. The visits behind and ahead of it keep
 * their ids as their `visitId`. `agentId` and `stripKey` go; `reopenedFrom`
 * stays, the ids a link written before a reopen kept a tab's id can name.
 *
 * A page drawn inside a file tab is kept in a group named for that tab
 * (`page:<id>`), which takes the tab's new id (`hostedRenames`). The old
 * keys are left as they are, for an older build to read.
 */

/** Each key the tabs were kept under, and the one they are kept under now. */
const MOVED_KEYS = {
  closesWaiting: ["closes-waiting.v1", "closes-waiting.v2"],
  groupList: ["tab-group-list.v2", "tab-group-list.v3"],
  strip: ["app-tabs.v2", "app-tabs.v3"],
} as const;

/** The prefix of each tab group's key, before and now. */
const GROUP_PREFIXES = ["tab-groups.v3/", "tab-groups.v4/"] as const;

/** What the group of a page drawn inside a tab is named by (`hostGroupOf`). */
const HOST_GROUP_PREFIX = "page:";

type Json = Record<string, unknown>;

/** A kept value read as a list, or an empty one for anything else. */
function listOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const list: unknown[] = value;
  return list;
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A visit kept behind or ahead of a tab, under its id as its visit's. */
function movedVisit(visit: unknown): unknown {
  if (!isObject(visit) || typeof visit.id !== "string") {
    return visit;
  }
  const { agentId: _agentId, id, stripKey: _stripKey, ...rest } = visit;
  return { ...rest, visitId: id };
}

/** A group's name, a page's group named for its tab's new id. */
function movedGroupName(group: string, newIds: ReadonlyMap<string, string>) {
  if (!group.startsWith(HOST_GROUP_PREFIX)) {
    return group;
  }
  const owner = group.slice(HOST_GROUP_PREFIX.length);
  return HOST_GROUP_PREFIX + (newIds.get(owner) ?? owner);
}

/**
 * A tab under the id agents named it by, its visit under the id it had.
 * `renames` gives the id of a tab with no `agentId` whose id is taken.
 */
function movedTab(
  tab: unknown,
  newIds: ReadonlyMap<string, string>,
  renames: ReadonlyMap<string, string> = newIds,
): unknown {
  if (!isObject(tab) || typeof tab.id !== "string") {
    return tab;
  }
  const { agentId, future, id, past, stripKey: _stripKey, ...rest } = tab;
  const tabId = typeof agentId === "string" ? agentId : (renames.get(id) ?? id);
  return {
    ...rest,
    ...(typeof rest.group === "string"
      ? { group: movedGroupName(rest.group, newIds) }
      : {}),
    id: tabId,
    ...(tabId === id ? {} : { visitId: id }),
    ...(Array.isArray(past) ? { past: past.map(movedVisit) } : {}),
    ...(Array.isArray(future) ? { future: future.map(movedVisit) } : {}),
  };
}

/**
 * What the page a file tab draws is renamed to: an earlier build kept it
 * under the id agents knew the tab by, which the tab takes, so the page
 * takes the id the tab had, which the tab's visit goes by now.
 */
function hostedRenames(before: string, now: string): Map<string, string> {
  return new Map([
    [
      now.slice(HOST_GROUP_PREFIX.length),
      before.slice(HOST_GROUP_PREFIX.length),
    ],
  ]);
}

/** The tabs a kept tab group's member has. */
function tabsOfMember(member: unknown): unknown[] {
  return isObject(member)
    ? listOf(member.sides).flatMap((side) =>
        isObject(side) ? listOf(side.tabs) : [],
      )
    : [];
}

/**
 * The id each tab in a kept file had, to the one it has now, for those whose
 * id changes: the tabs of its groups' members and of its closed lists.
 */
export function newTabIdsIn(keys: Json): Map<string, string> {
  const strip = keys[MOVED_KEYS.strip[0]];
  const closed = [
    keys[MOVED_KEYS.closesWaiting[0]],
    isObject(strip) ? strip.recentlyClosed : undefined,
  ].flatMap((entries) => listOf(entries));
  const tabs = [
    ...Object.entries(keys).flatMap(([key, value]) =>
      key.startsWith(GROUP_PREFIXES[0]) ? tabsOfMember(value) : [],
    ),
    ...closed.flatMap((entry) =>
      isObject(entry) ? [entry.groupTab, ...listOf(entry.groupTabs)] : [],
    ),
  ];
  return new Map(
    tabs.flatMap((tab) =>
      isObject(tab) &&
      typeof tab.id === "string" &&
      typeof tab.agentId === "string" &&
      tab.agentId !== tab.id
        ? [[tab.id, tab.agentId] as const]
        : [],
    ),
  );
}

/**
 * A tab group's member, its tabs moved and the tabs it names by id named by
 * their new ones, which `renames` gives.
 */
function movedGroupMember(
  member: unknown,
  newIds: ReadonlyMap<string, string>,
  renames: ReadonlyMap<string, string>,
): unknown {
  if (!isObject(member) || !Array.isArray(member.sides)) {
    return member;
  }
  const sides = member.sides.map((side: unknown) =>
    isObject(side) && Array.isArray(side.tabs) ? side : undefined,
  );
  const renamed = (id: unknown) =>
    typeof id === "string" ? (renames.get(id) ?? id) : id;
  return {
    ...member,
    ...(member.lead === undefined ? {} : { lead: renamed(member.lead) }),
    sides: member.sides.map((side: unknown, at) => {
      const kept = sides[at];
      if (kept === undefined) {
        return side;
      }
      return {
        ...kept,
        tabs: (kept.tabs as unknown[]).map((tab) =>
          movedTab(tab, newIds, renames),
        ),
        ...(kept.up === undefined ? {} : { up: renamed(kept.up) }),
      };
    }),
  };
}

/** A closed list's entries, the tabs each holds moved. */
function movedClosedEntries(
  entries: unknown,
  newIds: ReadonlyMap<string, string>,
): unknown {
  if (!Array.isArray(entries)) {
    return entries;
  }
  return entries.map((entry: unknown) =>
    isObject(entry)
      ? {
          ...entry,
          ...(entry.groupTab === undefined
            ? {}
            : { groupTab: movedTab(entry.groupTab, newIds) }),
          ...(Array.isArray(entry.groupTabs)
            ? {
                groupTabs: entry.groupTabs.map((tab: unknown) =>
                  movedTab(tab, newIds),
                ),
              }
            : {}),
        }
      : entry,
  );
}

/** Whether a kept file has any of the keys the tabs are kept under now. */
function hasMovedKeys(keys: Json): boolean {
  return Object.keys(keys).some(
    (key) =>
      key.startsWith(GROUP_PREFIXES[1]) ||
      Object.values(MOVED_KEYS).some(([, now]) => now === key),
  );
}

/**
 * The keys a kept file gains as its tabs move to where they are kept now,
 * each under its new key: none for a file that has any of the new keys
 * already, which has moved, or that kept no tabs. `newIds` is every kept
 * file's (`newTabIdsIn`), since a file tab's page can be kept in another
 * file than the tab. Deterministic, and nothing for a second run.
 */
export function movedTabKeys(
  keys: Json,
  newIds: ReadonlyMap<string, string> = newTabIdsIn(keys),
): Json {
  if (hasMovedKeys(keys)) {
    return {};
  }
  const moved: Json = {};
  for (const [key, value] of Object.entries(keys)) {
    if (key.startsWith(GROUP_PREFIXES[0])) {
      const before = key.slice(GROUP_PREFIXES[0].length);
      const group = movedGroupName(before, newIds);
      moved[GROUP_PREFIXES[1] + group] = movedGroupMember(
        value,
        newIds,
        group === before ? newIds : hostedRenames(before, group),
      );
    }
  }
  const [closesBefore, closesNow] = MOVED_KEYS.closesWaiting;
  if (keys[closesBefore] !== undefined) {
    moved[closesNow] = movedClosedEntries(keys[closesBefore], newIds);
  }
  const [listBefore, listNow] = MOVED_KEYS.groupList;
  if (keys[listBefore] !== undefined) {
    moved[listNow] = keys[listBefore];
  }
  const [stripBefore, stripNow] = MOVED_KEYS.strip;
  const strip = keys[stripBefore];
  if (strip !== undefined) {
    moved[stripNow] = isObject(strip)
      ? {
          ...strip,
          recentlyClosed: movedClosedEntries(strip.recentlyClosed, newIds),
        }
      : strip;
  }
  return moved;
}
