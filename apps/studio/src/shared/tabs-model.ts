import { type SideWidth } from "@/shared/window/side-widths";
import { type WindowTab } from "@/shared/window/window-tab";
import {
  closedGroupTabOf,
  closedTabGroupOf,
  MAX_RECENTLY_CLOSED,
} from "@/shared/window/closed-entry";
import {
  neighborAt,
  type Tab,
  type TabId,
  type TabsModel,
} from "@/shared/tabs";

/**
 * A window's own tabs and the pure transitions over it: selection, ordering,
 * reopen-closed. Main applies them as named changes (`app-tab-ops.ts`), and
 * the window shows them over what main last told it.
 *
 * Every function is pure: it returns a new model and never mutates the input,
 * so it is trivially unit-testable and safe to drive a Jotai atom.
 */
export type { TabsModel };

export function addTab(
  model: TabsModel,
  {
    history,
    iconName,
    id,
    pathname,
    select = true,
    title,
  }: {
    history?: Tab["history"];
    iconName?: Tab["iconName"];
    id: TabId;
    pathname: string;
    select?: boolean;
    title?: string;
  },
): TabsModel {
  // Any route may have multiple tabs open at once (e.g. two tabs of the same
  // project/task), like a browser. No single-tab collapsing.
  const tab: Tab = { history, iconName, id, pathname, title };
  return {
    ...model,
    selectedId: select ? id : model.selectedId,
    tabs: [...model.tabs, tab],
  };
}

export function closeTab(
  model: TabsModel,
  {
    closedAt = Date.now(),
    id,
    newTab,
  }: {
    closedAt?: number;
    id: TabId;
    /** Used to seed a fresh tab when the last one is closed. */
    newTab: { id: TabId; pathname: string };
  },
): TabsModel {
  const tab = model.tabs.find((t) => t.id === id);
  if (!tab) {
    return model;
  }

  const closingIndex = model.tabs.findIndex((t) => t.id === id);

  const tabs = model.tabs.filter((t) => t.id !== id);
  // `tab.history` is already fresh: TabView captures each router's live stack on
  // every navigation (see setTabPathname), so reopen restores from the model
  // rather than a separate close-time snapshot.
  const recentlyClosed = [
    { ...tab, closedAt, index: closingIndex },
    ...model.recentlyClosed,
  ].slice(0, MAX_RECENTLY_CLOSED);

  if (tabs.length === 0) {
    return {
      recentlyClosed,
      selectedId: newTab.id,
      tabs: [{ id: newTab.id, pathname: newTab.pathname }],
    };
  }

  const selectedId =
    model.selectedId === id
      ? neighborId(model.tabs, closingIndex)
      : model.selectedId;

  return { recentlyClosed, selectedId, tabs };
}

/** The groups listed just above and below a closed entry's group in the sidebar. */
type ClosedSidebarPlace = TabsModel["recentlyClosed"][number]["sidebarPlace"];

/**
 * A tab group's tab closed, on the window's closed list beside its own tabs:
 * at its group's address, holding the tab as its group had it and its place
 * among the group's tabs, where a reopen puts it back.
 */
export function closeGroupTab(
  model: TabsModel,
  {
    id,
    index,
    pathname,
    sidebarPlace,
    tab,
  }: {
    id: TabId;
    index: number;
    pathname: string;
    sidebarPlace?: ClosedSidebarPlace;
    tab: WindowTab;
  },
): TabsModel {
  return {
    ...model,
    recentlyClosed: [
      {
        closedAt: Date.now(),
        groupTab: tab,
        id,
        index,
        pathname,
        ...(sidebarPlace === undefined ? {} : { sidebarPlace }),
      },
      ...model.recentlyClosed,
    ].slice(0, MAX_RECENTLY_CLOSED),
  };
}

/**
 * A whole tab group closed, on the window's closed list beside its own
 * tabs: at the group's address, holding every tab it had, which of them
 * were up (`ups`, by their places among them), its project, pin, side panel, split width and name,
 * whether a link gave the name or the draft it stood for, and its place in the sidebar, so a reopen brings the group back as it was.
 */
export function closeTabGroup(
  model: TabsModel,
  {
    forOutsideLinks,
    id,
    name,
    namedByLink,
    namedForDraft,
    pathname,
    pinned,
    project,
    share,
    sidebarPlace,
    sidePanel,
    sideWidth,
    tabs,
    ups,
  }: {
    forOutsideLinks?: true;
    id: TabId;
    name?: string;
    namedByLink?: true;
    namedForDraft?: string;
    pathname: string;
    pinned?: boolean;
    project?: string;
    share?: number;
    sidebarPlace?: ClosedSidebarPlace;
    sidePanel?: boolean;
    sideWidth?: SideWidth;
    tabs: readonly WindowTab[];
    ups?: { active: number; beside?: number };
  },
): TabsModel {
  return {
    ...model,
    recentlyClosed: [
      {
        closedAt: Date.now(),
        groupTabs: tabs,
        id,
        ...(name === undefined ? {} : { name }),
        ...(namedByLink === undefined ? {} : { namedByLink }),
        ...(forOutsideLinks === undefined ? {} : { forOutsideLinks }),
        ...(namedForDraft === undefined ? {} : { namedForDraft }),
        pathname,
        pinned,
        project,
        ...(share === undefined ? {} : { share }),
        ...(sidebarPlace === undefined ? {} : { sidebarPlace }),
        ...(sidePanel === undefined ? {} : { sidePanel }),
        ...(sideWidth === undefined ? {} : { sideWidth }),
        ups,
      },
      ...model.recentlyClosed,
    ].slice(0, MAX_RECENTLY_CLOSED),
  };
}

/**
 * One side of a tab group closed, on the window's closed list: at the
 * group's address, holding the side's tabs, which side it was, which of
 * its tabs was up, and whether it had the keyboard, so a reopen brings the
 * side back as it was.
 */
export function closeGroupSide(
  model: TabsModel,
  {
    focused,
    id,
    pathname,
    side,
    sidebarPlace,
    tabs,
    up,
  }: {
    focused: boolean;
    id: TabId;
    pathname: string;
    side: 0 | 1;
    sidebarPlace?: ClosedSidebarPlace;
    tabs: readonly WindowTab[];
    up: number;
  },
): TabsModel {
  return {
    ...model,
    recentlyClosed: [
      {
        closedAt: Date.now(),
        focused,
        groupTabs: tabs,
        id,
        index: up,
        pathname,
        side,
        ...(sidebarPlace === undefined ? {} : { sidebarPlace }),
      },
      ...model.recentlyClosed,
    ].slice(0, MAX_RECENTLY_CLOSED),
  };
}

/** The closed list without one entry, by its id: one reopened. */
export function forgetClosed(model: TabsModel, { id }: { id: TabId }) {
  return {
    ...model,
    recentlyClosed: model.recentlyClosed.filter((each) => each.id !== id),
  };
}

/**
 * The closed list after a tab group on it came back, under the new id a group
 * comes back with (`to`): what closed in the group before it goes back into
 * it, and what closed beside it is listed beside it.
 */
export function withGroupCameBack(
  model: TabsModel,
  { from, to }: { from: string; to: string },
): TabsModel {
  const follow = <T extends { group: string }>(tab: T): T =>
    tab.group === from ? { ...tab, group: to } : tab;
  return {
    ...model,
    recentlyClosed: model.recentlyClosed.map((entry) => {
      const tab = closedGroupTabOf(entry);
      const tabs = closedTabGroupOf(entry);
      const place = entry.sidebarPlace;
      return {
        ...entry,
        ...(tab && { groupTab: follow(tab) }),
        ...(tabs && { groupTabs: tabs.map(follow) }),
        ...(place && {
          sidebarPlace: {
            ...place,
            ...(place.after === from && { after: to }),
            ...(place.before === from && { before: to }),
          },
        }),
      };
    }),
  };
}

/**
 * A tab gone to another window: out of the strip as a close would take it, and
 * not one this window can reopen.
 */
export function removeTab(
  model: TabsModel,
  { id, newTab }: { id: TabId; newTab: { id: TabId; pathname: string } },
): TabsModel {
  const closed = closeTab(model, { id, newTab });
  return closed === model
    ? model
    : { ...closed, recentlyClosed: model.recentlyClosed };
}

/** A tab from another window, up, at a place along the strip or at its end. */
export function insertTab(
  model: TabsModel,
  { index, tab }: { index?: number; tab: Tab },
): TabsModel {
  const others = model.tabs.filter((each) => each.id !== tab.id);
  const at =
    index === undefined ? others.length : Math.min(index, others.length);
  return {
    ...model,
    selectedId: tab.id,
    tabs: [...others.slice(0, at), tab, ...others.slice(at)],
  };
}

/**
 * Every tab but this one closed, up or not, and this one up. The closed go on
 * the closed list leftmost first, so reopening one after another puts the
 * strip back in the order it had.
 */
export function closeOtherTabs(
  model: TabsModel,
  { closedAt = Date.now(), id }: { closedAt?: number; id: TabId },
): TabsModel {
  return closeWhere(
    model,
    id,
    (index, keptIndex) => index !== keptIndex,
    closedAt,
  );
}

export function emptyTabsModel(): TabsModel {
  return { recentlyClosed: [], selectedId: null, tabs: [] };
}

/**
 * A closed tab back, up, at the place in the strip it was closed from, or at
 * the end of a strip that has since grown shorter than that. `entry` picks
 * one from the closed list, newest first; the newest when left out.
 */
export function reopenClosed(
  model: TabsModel,
  { entry = 0, id }: { entry?: number; id: TabId },
): TabsModel {
  const restored = model.recentlyClosed[entry];
  if (!restored) {
    return model;
  }
  const tab: Tab = {
    history: restored.history,
    iconName: restored.iconName,
    id,
    pathname: restored.pathname,
    title: restored.title,
  };
  const at = Math.min(
    Math.max(restored.index ?? model.tabs.length, 0),
    model.tabs.length,
  );
  return {
    recentlyClosed: model.recentlyClosed.filter((_, index) => index !== entry),
    selectedId: id,
    tabs: [...model.tabs.slice(0, at), tab, ...model.tabs.slice(at)],
  };
}

export function selectTab(model: TabsModel, { id }: { id: TabId }): TabsModel {
  if (!model.tabs.some((tab) => tab.id === id)) {
    return model;
  }
  return { ...model, selectedId: id };
}

/** Brings up the first tab `matches` finds, or a new one at `pathname` when none does. */
export function selectOrAddTab(
  model: TabsModel,
  {
    id,
    matches,
    pathname,
  }: { id: TabId; matches: (tab: Tab) => boolean; pathname: string },
): TabsModel {
  const existing = model.tabs.find(matches);
  return existing
    ? selectTab(model, { id: existing.id })
    : addTab(model, { id, pathname });
}

/**
 * Mirror a per-tab router navigation back into the model (drives the tab bar).
 * Also captures the router's live back/forward stack so persistence always
 * serializes a fresh history: without this the only history a tab ever carries
 * is a reopen-time seed that goes stale the moment the tab navigates again.
 */
export function setTabPathname(
  model: TabsModel,
  {
    history,
    id,
    pathname,
  }: { history?: Tab["history"]; id: TabId; pathname: string },
): TabsModel {
  return {
    ...model,
    tabs: model.tabs.map((tab) =>
      tab.id === id ? { ...tab, history, pathname } : tab,
    ),
  };
}

/**
 * Selects the neighbor of `closing` among the pre-removal tabs: prefers the tab
 * to the right, falls back to the left.
 */
function neighborId(tabs: Tab[], closingIndex: number) {
  return neighborAt(tabs, closingIndex)?.id ?? null;
}

/** The tabs a test picks closed at `closedAt`, onto the closed list leftmost first, and `id` up. */
function closeWhere(
  model: TabsModel,
  id: TabId,
  closes: (index: number, keptIndex: number) => boolean,
  closedAt: number,
): TabsModel {
  const keptIndex = model.tabs.findIndex((tab) => tab.id === id);
  if (keptIndex === -1) {
    return model;
  }
  const closed = model.tabs.flatMap((tab, index) =>
    closes(index, keptIndex) ? [{ ...tab, closedAt, index }] : [],
  );
  if (closed.length === 0) {
    return model;
  }
  return {
    recentlyClosed: [...closed, ...model.recentlyClosed].slice(
      0,
      MAX_RECENTLY_CLOSED,
    ),
    selectedId: id,
    tabs: model.tabs.filter((_, index) => !closes(index, keptIndex)),
  };
}
