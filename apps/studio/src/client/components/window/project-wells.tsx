import { mainKeptAtom } from "@/client/lib/kept-state";
import {
  applyProjectWellCommand,
  keptProjectWellsOf,
  PROJECT_WELLS_KEY,
  type ProjectWell,
  type ProjectWellCommand,
  projectWellCommand,
  SEEDED_WELLS,
} from "@/shared/project-wells";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { isEqual } from "radashi";
import { useEffect } from "react";

import { chatListOptions } from "./chat-list-query";
import { byNewestChat, type Project } from "./chats";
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

/** The wells set whole, as a test starts from them: nothing a window does. */
export const seedProjectWellsAtom = projectWells.seed;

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
 * The project a group's row wears as a corner badge: the one its chat is
 * filed under, read through `projectReadAs`, when that is a project in use
 * and not the one whose well the row sits in (`well`; none for a pinned or
 * loose row).
 */
export function rowBadge(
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
   * Its groups that have rows: all of them while it is open; folded, the
   * group up alone, when it is one of them.
   */
  shown: TabGroup[];
  /**
   * The group its head stands for while it is folded with none of its
   * groups up, which the group chords bring up from it: the one shown last.
   */
  standsFor: string | undefined;
}

/**
 * The sidebar's rows: the wells on top, each with this window's unpinned
 * groups listed in its project (read through `projectReadAs`); the pinned
 * groups under them; and the loose groups under New, whose project is
 * none, not in use, or not pinned here. A folded well shows the group up,
 * when it is one of its own, unless it was up as the well was folded
 * (`foldedAway`). `order` is the groups by the rows that
 * stand for them, as the group chords count them: a folded well counts once,
 * for the group up in it or the one its head stands for, and not at all
 * when it has none.
 */
export function sidebarRows({
  foldedAway,
  groupUp,
  open,
  projects,
  shownAt,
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
  /** When a group was last up, by its own record (`shownAt`). */
  shownAt: (group: string) => number | undefined;
  wells: null | readonly ProjectWell[];
}): {
  loose: TabGroup[];
  order: string[];
  pinned: TabGroup[];
  wells: WellRows[];
} {
  const live = new Map(
    projects.flatMap((project) =>
      project.retired === true ? [] : [[project.id, project] as const],
    ),
  );
  const shownWells = (wells ?? []).flatMap((well, index, all) => {
    const id = projectReadAs(well.id, projects);
    const project = live.get(id);
    const isFirst =
      all.findIndex((each) => projectReadAs(each.id, projects) === id) ===
      index;
    return project && isFirst
      ? [{ folded: well.folded === true, project }]
      : [];
  });
  const pinned = open.filter((entry) => isPinnedGroup(entry));
  const unpinned = open.filter((entry) => !isPinnedGroup(entry));
  const wellOf = (entry: TabGroup) =>
    entry.project === undefined
      ? undefined
      : projectReadAs(entry.project, projects);
  const wellRows = shownWells.map(({ folded, project }): WellRows => {
    const groups = unpinned.filter((entry) => wellOf(entry) === project.id);
    const up = groups.find(
      (entry) => entry.group === groupUp && entry.group !== foldedAway,
    );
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
      shown: folded ? (up ? [up] : []) : groups,
      standsFor: folded && !up ? lastShown?.group : undefined,
    };
  });
  const inWells = new Set(
    wellRows.flatMap((well) => well.groups.map((entry) => entry.group)),
  );
  const loose = unpinned.filter((entry) => !inWells.has(entry.group));
  const order = [
    ...wellRows.flatMap((well) =>
      well.standsFor === undefined
        ? well.shown.map((entry) => entry.group)
        : [well.standsFor],
    ),
    ...pinned.map((entry) => entry.group),
    ...loose.map((entry) => entry.group),
  ];
  return { loose, order, pinned, wells: wellRows };
}
