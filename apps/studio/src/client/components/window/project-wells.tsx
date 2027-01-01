import { keptAtom, mainKeptAtom } from "@/client/lib/kept-state";
import {
  applyProjectWellCommand,
  keptProjectWellsOf,
  PROJECT_WELLS_KEY,
  type ProjectWell,
  type ProjectWellCommand,
  projectWellCommand,
  SEEDED_WELLS,
  UNPINNED_WELLS_KEY,
} from "@/shared/project-wells";
import { useQuery } from "@tanstack/react-query";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { isEqual } from "radashi";
import { useEffect, useRef } from "react";

import { chatListOptions } from "./chat-list-query";
import { byNewestChat, type Project } from "./chats";
import { windowTabGroupsAtom } from "./open-groups";
import { tabGroupListCommand } from "@/shared/window/tab-group-list-ops";
import { isPinnedGroup, type TabGroup } from "./tab-groups";

const projectWells = mainKeptAtom<
  null | readonly ProjectWell[],
  ProjectWellCommand
>(PROJECT_WELLS_KEY, null, {
  apply: applyProjectWellCommand,
  file: "layout",
  read: (value) => keptProjectWellsOf(value) ?? null,
  share: (was, now) => (isEqual(was, now) ? was : now),
});

/**
 * The projects pinned to the sidebar on this computer as wells, in order,
 * the same in every window; null until they are first seeded. Main is their
 * one writer: a change is asked of it by name (`projectWellCommand`) and
 * shown here at once.
 */
export const projectWellsAtom = projectWells.atom;

/**
 * The wells set whole, as a test starts from them: nothing a window does.
 *
 * @testonly
 */
export const seedProjectWellsAtom = projectWells.seed;

/**
 * The wells this window keeps for projects unpinned while it had groups in
 * them (`UNPINNED_WELLS_KEY`), in no order of their own: each stands under
 * New where its first group is listed.
 */
export const unpinnedWellsAtom = keptAtom<readonly ProjectWell[]>(
  "window",
  UNPINNED_WELLS_KEY,
  [],
  (value, initial) => keptProjectWellsOf(value) ?? initial,
);

/**
 * The project a chat or a group filed under `id` is read as: the project a
 * folded-in second id stands for, which `listProjects` lists as a retired
 * copy of it under that id with `aliasOf` naming it, else `id` itself.
 */
export function projectReadAs(
  id: string,
  projects: readonly Project[],
): string {
  const listed = projects.find((project) => project.id === id);
  if (listed?.retired !== true || listed.aliasOf === undefined) {
    return id;
  }
  const winner = projects.find(
    (project) =>
      project.id === listed.aliasOf &&
      project.retired !== true &&
      project.name === listed.name,
  );
  return winner?.id ?? id;
}

/**
 * The project in use that `id` is read as (`projectReadAs`), as the project
 * picker lists it: none for a deleted one.
 */
export function liveProject(
  id: string,
  projects: readonly Project[],
): Project | undefined {
  const readAs = projectReadAs(id, projects);
  return projects.find(
    (project) => project.id === readAs && project.retired !== true,
  );
}

/**
 * Whose pin a group offers, in its row's menu, its row and ⌘K: a group
 * that belongs to a project in use (made in it, or listed in its well,
 * pinned or dashed) offers that project's, pinned to the sidebar as a well
 * or not (`wells`); any other, and a group pinned on its own, its own.
 */
export function groupPinOf(
  entry: TabGroup,
  projects: readonly Project[],
  wells: null | readonly ProjectWell[],
):
  | { isPinned: boolean; kind: "group" }
  | { isPinned: boolean; kind: "project"; project: Project } {
  const project =
    entry.pinned || entry.project === undefined
      ? undefined
      : liveProject(entry.project, projects);
  if (project === undefined) {
    return { isPinned: entry.pinned, kind: "group" };
  }
  return {
    isPinned:
      wells?.some((well) => projectReadAs(well.id, projects) === project.id) ===
      true,
    kind: "project",
    project,
  };
}

/**
 * The projects a computer starts with pinned: the `SEEDED_WELLS` in use
 * whose chats moved most recently, a chat filed under a folded-in second id
 * counting for the project it is read as, then the newest made.
 */
export function seededWellIds(
  projects: readonly Project[],
  chats: readonly { lastUserMessageAt: number; project?: string }[],
): string[] {
  const read = chats.map((chat) =>
    chat.project === undefined
      ? chat
      : { ...chat, project: projectReadAs(chat.project, projects) },
  );
  return byNewestChat(
    projects.filter((project) => project.retired !== true),
    read,
  )
    .slice(0, SEEDED_WELLS)
    .map((project) => project.id);
}

/**
 * Seeds the wells on the first read of a computer that has none kept
 * (`seededWellIds`), once the projects and the chats are read: the first
 * window to ask seeds them, and main takes no later ask. Draws nothing.
 */
export function SeedProjectWells({
  projects,
}: {
  projects: readonly Project[] | undefined;
}) {
  const [wells, changeWells] = useAtom(projectWellsAtom);
  const chats = useQuery({
    ...chatListOptions(),
    enabled: wells === null,
  }).data;
  useEffect(() => {
    if (wells === null && projects !== undefined && chats !== undefined) {
      changeWells(
        projectWellCommand("seed", { ids: seededWellIds(projects, chats) }),
      );
    }
  }, [changeWells, chats, projects, wells]);
  return null;
}

/**
 * The project a group's row names under its title: the one its chat is filed
 * under, read through `projectReadAs`, when that is a project in use and not
 * the one whose well the row sits in (`well`; none for a pinned or loose
 * row).
 */
export function rowShownProject(
  entry: TabGroup,
  well: string | undefined,
  projects: readonly Project[],
): Project | undefined {
  if (entry.kind !== "chat" || entry.chat.project === undefined) {
    return undefined;
  }
  const id = projectReadAs(entry.chat.project, projects);
  return id === well
    ? undefined
    : projects.find((project) => project.id === id && project.retired !== true);
}

/** One well as the sidebar draws it. */
export interface WellRows {
  folded: boolean;
  /** This window's groups in it, in the window's order. */
  groups: TabGroup[];
  project: Project;
  /**
   * Its groups that have rows: all of them while it is open; folded, those
   * with something for the person (`TabGroup.need`) and the group up.
   */
  shown: TabGroup[];
  /**
   * The group its head stands for while it is folded with no row under it,
   * which the group chords bring up from it: the one shown last.
   */
  standsFor: string | undefined;
}

/**
 * One thing under New: a group's row, or the well of a project unpinned
 * while this window had groups in it (`unpinnedWellsAtom`).
 */
export type LooseItem =
  | { entry: TabGroup; kind: "group" }
  | { kind: "well"; well: WellRows };

/**
 * The sidebar's rows: the wells on top, each with this window's unpinned
 * groups listed in its project (read through `projectReadAs`); the pinned
 * groups under them; and under New the loose groups, whose project is
 * none, not in use, or not pinned here, the groups of a project this window
 * keeps an unpinned well for (`unpinnedWells`) together in that well, which
 * stands where its first group is listed. A folded well still shows its
 * groups with a chat that waits on the person, stopped short or has a reply
 * unseen, and the group up, when it is one of its own, unless it was up as the
 * well was folded (`foldedAway`): so a group read or answered keeps its row
 * until another group is up. `order` is the groups by the rows that
 * stand for them, as the group chords count them: a folded well counts for
 * the groups it shows, or once for the one its head stands for, and not at
 * all when it has none. The group the Projects row stands for
 * (`projectsGroup`) has no row among them.
 */
export function sidebarRows({
  foldedAway,
  groupUp,
  open: listed,
  projects,
  projectsGroup,
  shownAt,
  unpinnedWells = [],
  wells,
}: {
  /**
   * The group that was up as the person folded the well it is in: it folds
   * away with the rest rather than staying out, until another group is up.
   */
  foldedAway?: string | undefined;
  groupUp: string | undefined;
  open: readonly TabGroup[];
  projects: readonly Project[];
  /** The group the Projects row stands for (`projectsGroupIn`). */
  projectsGroup?: string | undefined;
  /** When a group was last up, by its own record (`shownAt`). */
  shownAt: (group: string) => number | undefined;
  /** The unpinned wells this window keeps. */
  unpinnedWells?: readonly ProjectWell[];
  wells: null | readonly ProjectWell[];
}): {
  loose: LooseItem[];
  order: string[];
  pinned: TabGroup[];
  wells: WellRows[];
} {
  const open = listed.filter((entry) => entry.group !== projectsGroup);
  const live = new Map(
    projects.flatMap((project) =>
      project.retired === true ? [] : [[project.id, project] as const],
    ),
  );
  /** The wells of `kept` whose project is in use, each project once. */
  const inUse = (kept: readonly ProjectWell[]) =>
    kept.flatMap((well, index, all) => {
      const id = projectReadAs(well.id, projects);
      const project = live.get(id);
      const isFirst =
        all.findIndex((each) => projectReadAs(each.id, projects) === id) ===
        index;
      return project && isFirst
        ? [{ folded: well.folded === true, project }]
        : [];
    });
  const shownWells = inUse(wells ?? []);
  const pinned = open.filter((entry) => isPinnedGroup(entry));
  const unpinned = open.filter((entry) => !isPinnedGroup(entry));
  const wellOf = (entry: TabGroup) =>
    entry.project === undefined
      ? undefined
      : projectReadAs(entry.project, projects);
  const rowsOf = (
    { folded, project }: { folded: boolean; project: Project },
    from: readonly TabGroup[],
  ): WellRows => {
    const groups = from.filter((entry) => wellOf(entry) === project.id);
    const shown = folded
      ? groups.filter(
          (entry) =>
            entry.need !== undefined ||
            (entry.group === groupUp && entry.group !== foldedAway),
        )
      : groups;
    const lastShown = groups.reduce<TabGroup | undefined>(
      (best, entry) =>
        best === undefined ||
        (shownAt(entry.group) ?? 0) > (shownAt(best.group) ?? 0)
          ? entry
          : best,
      undefined,
    );
    return {
      folded,
      groups,
      project,
      shown,
      standsFor: folded && shown.length === 0 ? lastShown?.group : undefined,
    };
  };
  const wellRows = shownWells.map((well) => rowsOf(well, unpinned));
  const inWells = new Set(
    wellRows.flatMap((well) => well.groups.map((entry) => entry.group)),
  );
  const rest = unpinned.filter((entry) => !inWells.has(entry.group));
  const pinnedHere = new Set(shownWells.map((well) => well.project.id));
  const keptHere = new Map(
    inUse(unpinnedWells).flatMap((well) =>
      pinnedHere.has(well.project.id) ? [] : [[well.project.id, well] as const],
    ),
  );
  const placed = new Set<string>();
  const loose = rest.flatMap((entry): LooseItem[] => {
    const id = wellOf(entry);
    const kept = id === undefined ? undefined : keptHere.get(id);
    if (id === undefined || kept === undefined) {
      return [{ entry, kind: "group" }];
    }
    if (placed.has(id)) {
      return [];
    }
    placed.add(id);
    return [{ kind: "well", well: rowsOf(kept, rest) }];
  });
  const counted = (well: WellRows) =>
    well.standsFor === undefined
      ? well.shown.map((entry) => entry.group)
      : [well.standsFor];
  const order = [
    ...wellRows.flatMap(counted),
    ...pinned.map((entry) => entry.group),
    ...loose.flatMap((item) =>
      item.kind === "group" ? [item.entry.group] : counted(item.well),
    ),
  ];
  return { loose, order, pinned, wells: wellRows };
}

/** A project's tab groups in other open windows, by key, and how many windows they are in. */
export interface GroupsElsewhere {
  groups: ReadonlySet<string>;
  windows: number;
}

/**
 * The tab groups the other open windows have in each well of this window's
 * sidebar that has any there, by project: those its head would count if
 * they were in this window (`sidebarRows`).
 */
export function groupsElsewhereByProject({
  elsewhere,
  projects,
  unpinnedWells,
  wells,
  windows,
}: {
  /** The groups the other open windows have open. */
  elsewhere: readonly TabGroup[];
  projects: readonly Project[];
  unpinnedWells: readonly ProjectWell[];
  wells: null | readonly ProjectWell[];
  /** Each other open window's groups, by key. */
  windows: readonly (readonly string[])[];
}): ReadonlyMap<string, GroupsElsewhere> {
  const rows = sidebarRows({
    groupUp: undefined,
    open: elsewhere,
    projects,
    shownAt: () => undefined,
    unpinnedWells,
    wells,
  });
  const unpinned = rows.loose.flatMap((item) =>
    item.kind === "well" ? [item.well] : [],
  );
  return new Map(
    [...rows.wells, ...unpinned]
      .filter((well) => well.groups.length > 0)
      .map((well) => {
        // A group moving between two windows is listed by both for a moment.
        const groups = new Set(well.groups.map((entry) => entry.group));
        return [
          well.project.id,
          {
            groups,
            windows: windows.filter((listed) =>
              listed.some((group) => groups.has(group)),
            ).length,
          },
        ];
      }),
  );
}

/**
 * Every group the sidebar lists, as one list in its order: the wells'
 * groups, a folded well's included, then the pinned rows, then the rows
 * under New, a well among them giving all its groups where it stands.
 */
export function groupsInSidebarOrder({
  loose,
  pinned,
  wells,
}: Pick<ReturnType<typeof sidebarRows>, "loose" | "pinned" | "wells">) {
  return [
    ...wells.flatMap((well) => well.groups),
    ...pinned,
    ...loose.flatMap((item) =>
      item.kind === "group" ? [item.entry] : item.well.groups,
    ),
  ];
}

/**
 * The groups a row's Close Other Tab Groups, Close Tab Groups Above and
 * Close Tab Groups Below close: only the rows of the list `group` sits in,
 * a well's for a row in a well and the loose groups' for a loose one, so
 * closing from one list leaves every other list as it was. Other counts
 * the rows a folded well keeps out of sight; Above and Below only rows
 * shown. A pinned row, and a group with no row, close none around them,
 * as the pinned ones stay open.
 */
export function groupsAround(
  group: string,
  { loose, wells }: { loose: readonly LooseItem[]; wells: readonly WellRows[] },
): { above: string[]; below: string[]; others: string[] } {
  const ids = (entries: readonly TabGroup[]) =>
    entries.map((entry) => entry.group);
  const well = [
    ...wells,
    ...loose.flatMap((item) => (item.kind === "well" ? [item.well] : [])),
  ].find((each) => each.groups.some((entry) => entry.group === group));
  const looseGroups = loose.flatMap((item) =>
    item.kind === "group" ? [item.entry.group] : [],
  );
  const all = well === undefined ? looseGroups : ids(well.groups);
  const shown = well === undefined ? looseGroups : ids(well.shown);
  const at = shown.indexOf(group);
  if (!all.includes(group)) {
    return { above: [], below: [], others: [] };
  }
  return {
    above: at === -1 ? [] : shown.slice(0, at),
    below: at === -1 ? [] : shown.slice(at + 1),
    others: all.filter((each) => each !== group),
  };
}

/**
 * The unpinned wells a window keeps after the pinned wells go from `was` to
 * `now`: a project unpinned while the window has groups in it (read through
 * `projectReadAs`) gets one, open; one pinned again, no longer in use, or
 * with no group left in the window goes. `toTop` is the groups of the
 * projects just unpinned, in the window's order, which go to the top of the
 * rows under New, nearest where the well was. `wells` is `kept` itself when
 * nothing changes.
 */
export function unpinnedWellsAfter({
  kept,
  now,
  open,
  projects,
  was,
}: {
  kept: readonly ProjectWell[];
  now: null | readonly ProjectWell[];
  open: readonly TabGroup[];
  projects: readonly Project[];
  was: null | readonly ProjectWell[];
}): { toTop: string[]; wells: readonly ProjectWell[] } {
  const readAs = (id: string) => projectReadAs(id, projects);
  const pinnedNow = new Set((now ?? []).map((well) => readAs(well.id)));
  const hasGroups = (id: string) =>
    open.some(
      (entry) =>
        !isPinnedGroup(entry) &&
        entry.project !== undefined &&
        readAs(entry.project) === id,
    );
  const isKept = (id: string) =>
    !pinnedNow.has(id) &&
    liveProject(id, projects) !== undefined &&
    hasGroups(id);
  const unpinned = [
    ...new Set(
      (was ?? [])
        .map((well) => readAs(well.id))
        .filter(
          (id) => isKept(id) && !kept.some((well) => readAs(well.id) === id),
        ),
    ),
  ];
  const wells: readonly ProjectWell[] = [
    ...unpinned.map((id) => ({ id })),
    ...kept.filter((well) => isKept(readAs(well.id))),
  ];
  return {
    toTop: open.flatMap((entry) =>
      entry.project !== undefined &&
      !isPinnedGroup(entry) &&
      unpinned.includes(readAs(entry.project))
        ? [entry.group]
        : [],
    ),
    wells: isEqual(wells, kept) ? kept : wells,
  };
}

/**
 * Keeps this window's unpinned wells (`unpinnedWellsAfter`) as the pinned
 * wells and its groups change, whichever window unpinned the project, and
 * moves the groups of a project just unpinned to the top of the rows under
 * New. Waits for the projects, without which no well reads as in use.
 * Draws nothing.
 */
export function KeepUnpinnedWells({
  open,
  projects,
}: {
  open: readonly TabGroup[];
  projects: readonly Project[] | undefined;
}) {
  const wells = useAtomValue(projectWellsAtom);
  const [kept, setKept] = useAtom(unpinnedWellsAtom);
  const list = useSetAtom(windowTabGroupsAtom);
  const was = useRef(wells);
  useEffect(() => {
    if (projects === undefined) {
      return;
    }
    const after = unpinnedWellsAfter({
      kept,
      now: wells,
      open,
      projects,
      was: was.current,
    });
    was.current = wells;
    for (const group of after.toTop.toReversed()) {
      list(tabGroupListCommand("listGroup", { group, place: {} }));
    }
    if (after.wells !== kept) {
      setKept(after.wells);
    }
  }, [kept, list, open, projects, setKept, wells]);
  return null;
}
