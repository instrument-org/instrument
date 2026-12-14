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
 * The old keys are left as they are, for an older build to read.
 */

/** Each key the tabs were kept under, and the one they are kept under now. */
const MOVED_KEYS = {
  closesWaiting: ["closes-waiting.v1", "closes-waiting.v2"],
  groupList: ["tab-group-list.v2", "tab-group-list.v3"],
  strip: ["app-tabs.v2", "app-tabs.v3"],
} as const;

/** The prefix of each tab group's key, before and now. */
const GROUP_PREFIXES = ["tab-groups.v3/", "tab-groups.v4/"] as const;

type Json = Record<string, unknown>;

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

/** A tab under the id agents named it by, its visit under the id it had. */
function movedTab(tab: unknown): unknown {
  if (!isObject(tab) || typeof tab.id !== "string") {
    return tab;
  }
  const { agentId, future, id, past, stripKey: _stripKey, ...rest } = tab;
  const tabId = typeof agentId === "string" ? agentId : id;
  return {
    ...rest,
    id: tabId,
    ...(tabId === id ? {} : { visitId: id }),
    ...(Array.isArray(past) ? { past: past.map(movedVisit) } : {}),
    ...(Array.isArray(future) ? { future: future.map(movedVisit) } : {}),
  };
}

/** The id each of a group's tabs had, to the one it has now. */
function newIdsOf(tabs: readonly unknown[]): Map<string, string> {
  return new Map(
    tabs.flatMap((tab) =>
      isObject(tab) &&
      typeof tab.id === "string" &&
      typeof tab.agentId === "string"
        ? [[tab.id, tab.agentId] as const]
        : [],
    ),
  );
}

/** A tab group's member, its tabs moved and the tabs it names by id named by their new ones. */
function movedGroupMember(member: unknown): unknown {
  if (!isObject(member) || !Array.isArray(member.sides)) {
    return member;
  }
  const sides = member.sides.map((side: unknown) =>
    isObject(side) && Array.isArray(side.tabs) ? side : undefined,
  );
  const newIds = newIdsOf(sides.flatMap((side) => side?.tabs ?? []));
  const renamed = (id: unknown) =>
    typeof id === "string" ? (newIds.get(id) ?? id) : id;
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
        tabs: (kept.tabs as unknown[]).map(movedTab),
        ...(kept.up === undefined ? {} : { up: renamed(kept.up) }),
      };
    }),
  };
}

/** A closed list's entries, the tabs each holds moved. */
function movedClosedEntries(entries: unknown): unknown {
  if (!Array.isArray(entries)) {
    return entries;
  }
  return entries.map((entry: unknown) =>
    isObject(entry)
      ? {
          ...entry,
          ...(entry.groupTab === undefined
            ? {}
            : { groupTab: movedTab(entry.groupTab) }),
          ...(Array.isArray(entry.groupTabs)
            ? { groupTabs: entry.groupTabs.map(movedTab) }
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
 * already, which has moved, or that kept no tabs. Deterministic, and
 * nothing for a second run.
 */
export function movedTabKeys(keys: Json): Json {
  if (hasMovedKeys(keys)) {
    return {};
  }
  const moved: Json = {};
  for (const [key, value] of Object.entries(keys)) {
    if (key.startsWith(GROUP_PREFIXES[0])) {
      moved[GROUP_PREFIXES[1] + key.slice(GROUP_PREFIXES[0].length)] =
        movedGroupMember(value);
    }
  }
  const [closesBefore, closesNow] = MOVED_KEYS.closesWaiting;
  if (keys[closesBefore] !== undefined) {
    moved[closesNow] = movedClosedEntries(keys[closesBefore]);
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
          recentlyClosed: movedClosedEntries(strip.recentlyClosed),
        }
      : strip;
  }
  return moved;
}
