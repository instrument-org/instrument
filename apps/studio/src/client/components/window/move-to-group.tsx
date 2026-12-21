import { type ChatId } from "@instrument-org/workspace/client";
import { useAtomValue } from "jotai";

import { type Project } from "./chats";
import { GroupRowLines } from "./group-row-lines";
import { type OpenGroupRow, useOpenGroupRows } from "./open-group-rows";
import { windowTabGroupsAtom } from "./open-groups";
import {
  groupsInSidebarOrder,
  liveProject,
  projectWellsAtom,
  rowShownProject,
  sidebarRows,
  unpinnedWellsAtom,
} from "./project-wells";
import { useShell } from "./shell-context";
import { useOpenGroups, useTabGroupActions } from "./tab-groups";
import { projectsGroupIn } from "@/shared/window/tab-model";
import { useWindowTabs } from "./window-tabs";

/** A group a tab can move to, drawn as its row in the sidebar. */
export interface GroupToMoveTo {
  /** The project its row names under its title, as a row outside a well does (`rowShownProject`). */
  shownProject: Project | undefined;
  /** The project it is in: the one whose list in the sidebar it is in, else the one its row names. */
  project: Project | undefined;
  row: OpenGroupRow;
}

const NO_GROUPS: readonly string[] = [];

/**
 * The window's other tab groups a tab in `group` can move to, in the
 * sidebar's order with a folded well's groups among them
 * (`groupsInSidebarOrder`), less `group` itself and the group the Projects
 * row stands for.
 */
export function useGroupsToMoveTo(
  group: string | undefined,
  {
    chatTitles,
    enabled,
    projects,
  }: {
    chatTitles: Map<ChatId, string>;
    /** Whether the titles pages give themselves are read off the disk (`useOpenGroupRows`). */
    enabled: boolean;
    projects: readonly Project[];
  },
): GroupToMoveTo[] {
  const { open } = useOpenGroups();
  const { groupOwn } = useWindowTabs();
  const wells = useAtomValue(projectWellsAtom);
  const unpinnedWells = useAtomValue(unpinnedWellsAtom);
  const listed = useAtomValue(windowTabGroupsAtom) ?? NO_GROUPS;
  const rows = useOpenGroupRows({ chatTitles, enabled });
  const projectsGroup = projectsGroupIn({ groups: groupOwn }, listed);
  const ordered = groupsInSidebarOrder(
    sidebarRows({
      groupUp: undefined,
      open,
      projects,
      projectsGroup,
      shownAt: () => undefined,
      unpinnedWells,
      wells,
    }),
  );
  return ordered.flatMap((entry) => {
    const row = rows.find((each) => each.entry.group === entry.group);
    if (entry.group === group || row === undefined) {
      return [];
    }
    const shownProject = rowShownProject(entry, undefined, projects);
    const listedIn =
      entry.project === undefined
        ? undefined
        : liveProject(entry.project, projects);
    return [{ shownProject, project: listedIn ?? shownProject, row }];
  });
}

/**
 * A tab moved to the end of another group, up there, while the window
 * stays on the group it shows. A group the tab leaves with nothing closes,
 * as a tab dropped on its row in the sidebar leaves it, and the window then
 * goes where the tab went.
 */
export function useMoveTabToGroup() {
  const groups = useTabGroupActions();
  return (id: string, group: string) => {
    const onScreen = groups.groupUp();
    groups.moveTab(id, group);
    if (onScreen !== undefined && !groups.hasTabs(onScreen)) {
      groups.show(group);
    }
  };
}

/**
 * A tab to a new tab group of its own, up in the window, listed where its
 * group is: in the same project, right after it unless that one is pinned.
 */
export function useMoveTabToNewGroup() {
  const groups = useTabGroupActions();
  const { groupOwn } = useWindowTabs();
  return (id: string, from: string) => {
    groups.make({
      moving: id,
      project: groupOwn[from]?.project ?? null,
      ...(groupOwn[from]?.pinned ? {} : { place: { after: from } }),
    });
  };
}

/** A group in a list of them, as its row in the sidebar draws it. */
export function GroupToMoveToRow({
  shownProject,
  row,
  titleRanges = null,
}: Pick<GroupToMoveTo, "shownProject" | "row"> & {
  /** What a search matched in the title. */
  titleRanges?: null | number[];
}) {
  const { chatTitles } = useShell();
  const own = useWindowTabs().groupOwn[row.entry.group];
  return (
    <GroupRowLines
      shownProject={shownProject}
      chatTitles={chatTitles}
      held={own?.lead}
      isOnScreen={false}
      name={own?.name}
      sides={row.sides}
      titleRanges={titleRanges}
    />
  );
}
