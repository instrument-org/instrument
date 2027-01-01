import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  type GroupTabLanding,
  groupOfWholeKey,
  splitSideKey,
  TabIdSchema,
  type TabMoveDestination,
  type TabStanding,
  tabUpOfSideKey,
  wholeGroupKey,
} from "@/shared/tabs";
import { browserTargetOf } from "@instrument-org/workspace/client";
import { useStore } from "jotai";

import { tabsOfHeldGroup, tabsOfHeldSide } from "./drag/held-tabs";
import { endFromElsewhere } from "./drag/session";
import { type Held } from "./drag/types";
import { settleTabMove } from "./move-tab";
import { fillRoom } from "./sidebar-drop";
import { showTabCarryView, tabCarryViewAtom } from "./tab-carry-view";
import {
  groupLayoutOf,
  sideIndexOf,
  tabsIn,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { type TabGroup, useOpenGroups, useTabGroupActions } from "./tab-groups";
import { windowTabGroupsAtom } from "./open-groups";
import { groupHref } from "@/shared/window/window-href";
import {
  groupOnScreenAtom,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

type TabCarryEnd = RPCOutput["window"]["endTabCarry"];

/** A whole group as another window would take it: under its own key, with the page of every tab it has. */
export function wholeGroupStanding(
  state: WindowTabs,
  group: string,
): TabStanding {
  return {
    pages: tabsIn(state, group).flatMap((tab) =>
      tab.kind === "page" ? [browserTargetOf(visitIdOf(tab))] : [],
    ),
    tab: {
      id: TabIdSchema.parse(wholeGroupKey(group)),
      pathname: groupHref(group),
    },
  };
}

/** A split's side as another window would take it: under its own key, with the page of every tab on it; none once its group is one side. */
export function splitSideStanding(
  state: WindowTabs,
  held: Extract<Held, { kind: "side" }>,
): TabStanding | undefined {
  const { front, tabs } = tabsOfHeldSide(
    held,
    groupLayoutOf(state, held.group),
  );
  if (front === undefined) {
    return undefined;
  }
  return {
    pages: tabs.flatMap((tab) =>
      tab.kind === "page" ? [browserTargetOf(visitIdOf(tab))] : [],
    ),
    tab: {
      id: TabIdSchema.parse(splitSideKey(front)),
      pathname: groupHref(held.group),
    },
  };
}

/** The split's side a tab is on, as a drag holds it; none in a group of one side. */
export function heldSideOf(
  state: WindowTabs,
  id: string,
): Extract<Held, { kind: "side" }> | undefined {
  const group = state.tabs.find((tab) => tab.id === id)?.group;
  if (group === undefined) {
    return undefined;
  }
  const layout = groupLayoutOf(state, group);
  const side = sideIndexOf(layout, id);
  return layout.sides.length === 2 && side !== undefined
    ? { group, kind: "side", side }
    : undefined;
}

/** A group's tab as another window would take it: by its strip key, with its page. */
export function groupTabStanding(
  state: WindowTabs,
  key: string,
): TabStanding | undefined {
  const tab = state.tabs.find((each) => each.id === key);
  if (!tab) {
    return undefined;
  }
  return {
    pages: tab.kind === "page" ? [browserTargetOf(visitIdOf(tab))] : [],
    tab: {
      id: TabIdSchema.parse(key),
      pathname:
        tab.kind === "page" ? (tab.url ?? tab.openedUrl ?? "") : tab.href,
    },
  };
}

/**
 * Whether a tab is all its group has: such a tab takes its group along to a
 * window of its own, its name and pin included.
 */
function isWholeGroup(state: WindowTabs, tab: WindowTab) {
  return (
    tab.group !== undefined &&
    tabsIn(state, tab.group).every((each) => each.id === tab.id)
  );
}

/**
 * Once main has said a tab went to another window, a group it took along
 * comes off this window's list. A window that closes for it goes on showing
 * what it shows until it has gone.
 */
export function useLetGoOfWholeGroup() {
  const store = useStore();
  const groups = useTabGroupActions();
  const { open } = useOpenGroups();
  return (key: string, end: TabCarryEnd, from: string | undefined) => {
    if (end.kind !== "losesTab") {
      return;
    }
    const state = store.get(windowTabsAtom);
    const tab = state.tabs.find((each) => each.id === key);
    if (
      tab &&
      from !== undefined &&
      tab.group === from &&
      isWholeGroup(state, tab)
    ) {
      groups.letGo(from, open);
    }
  };
}

/**
 * Whether a group's tab is all its window holds, which main reads as a
 * window's only tab: the window's one group has this one tab. Such a window
 * goes with the tab, and closes once the tab lands in another.
 */
export function holdsOnly(
  group: string,
  tabs: readonly WindowTab[],
  open: readonly TabGroup[],
) {
  return tabs.length === 1 && open.every((entry) => entry.group === group);
}

/**
 * What a window does with a group's tab from elsewhere: takes one let go over
 * it into its groups, where it landed, and sends the tab up to a window of its
 * own (Tab > Move Tab to New Window) as a drag let go in the open would.
 */
export function useGroupTabMoves() {
  const store = useStore();
  const windowTabs = useWindowTabs();
  const groups = useTabGroupActions();
  const { open } = useOpenGroups();
  const letGoOfWholeGroup = useLetGoOfWholeGroup();
  /** The tab out to a window of its own or another open one, by main's carry (`moveTab`). */
  const moveOut = (id: string, to: TabMoveDestination) => {
    const state = store.get(windowTabsAtom);
    const tab = state.tabs.find((each) => each.id === id);
    const { group } = tab ?? {};
    if (!tab || group === undefined) {
      return;
    }
    const key = tab.id;
    const moving = groupTabStanding(state, key);
    const isOnlyTab = holdsOnly(group, tabsIn(state, group), open);
    // A window's only tab is in a window of its own already.
    if (!moving || (isOnlyTab && to.kind === "new")) {
      return;
    }
    void rpcClient.window.moveTab
      .call({ isOnlyTab, moving, to })
      .catch(() => ({ kind: "none" as const }))
      .then((end) => {
        settleTabMove(end);
        letGoOfWholeGroup(key, end, group);
      });
  };
  /**
   * A window come up for what landed lists it alone: the new group it came
   * up on leaves its list, along with any other it had.
   */
  const listAlone = (group: string) => {
    const others = (store.get(windowTabGroupsAtom) ?? []).filter(
      (each) => each !== group,
    );
    if (others.length > 0) {
      groups.closeAll(others, group);
    }
  };
  /** Tabs from another window, a whole group's or a split's side's, among a side's tabs of a group here, or on a side's page there, the one that was up there up. */
  const bringInto = (
    group: string,
    { front, ids }: { front: string | undefined; ids: readonly string[] },
    landing: Extract<GroupTabLanding, { kind: "side" | "tabs" }>,
  ) => {
    const side = landing.side ?? 0;
    const end =
      groupLayoutOf(store.get(windowTabsAtom), group).sides[side]?.tabs
        .length ?? 0;
    ids.forEach((id, index) => {
      groups.moveTab(
        id,
        group,
        landing.kind === "tabs"
          ? { index: (landing.index ?? end) + index, side, split: false }
          : { side: landing.side, split: landing.split && index === 0 },
      );
    });
    if (front !== undefined) {
      windowTabs.arriveAt(front);
    }
  };
  /** A split's side from another window: into the group up or one listed, where it was let go, or as a group of its own. */
  const receiveSide = (tabUp: string, landing: GroupTabLanding) => {
    const state = store.get(windowTabsAtom);
    const held = heldSideOf(state, tabUp);
    if (!held) {
      return;
    }
    const groupUp = store.get(groupOnScreenAtom);
    const fill = (group: string) => {
      groups.moveSide(held.group, held.side, group);
    };
    if (landing.kind === "group") {
      fill(landing.group);
      groups.show(landing.group);
      return;
    }
    if (landing.kind !== "new" && groupUp !== undefined) {
      const { front, tabs } = tabsOfHeldSide(
        held,
        groupLayoutOf(state, held.group),
      );
      bringInto(groupUp, { front, ids: tabs.map((tab) => tab.id) }, landing);
      return;
    }
    const at = landing.kind === "new" ? landing.at : undefined;
    const made = groups.make({ fill, ...(at ? { place: at } : {}) });
    if (at) {
      fillRoom(made);
    }
    if (landing.kind === "new" && landing.isWindowOfItsOwn === true) {
      listAlone(made);
    }
  };
  /**
   * A whole group from another window: its tabs among a side's tabs of the
   * group up, or on a side's page there, where it was let go on one, as a
   * group of this window's let go there (`moveTo` in `use-drag-system.ts`);
   * otherwise listed where it was let go, or at the top, and up.
   */
  const receiveWhole = (group: string, landing: GroupTabLanding) => {
    const groupUp = store.get(groupOnScreenAtom);
    if (
      (landing.kind === "tabs" || landing.kind === "side") &&
      groupUp !== undefined &&
      groupUp !== group
    ) {
      bringInto(
        groupUp,
        tabsOfHeldGroup(
          { group, height: 0, kind: "group" },
          store.get(windowTabsAtom),
        ),
        landing,
      );
      return;
    }
    // Let go in the list, it is listed in the project there (`place`).
    groups.place(group, landing.kind === "new" && landing.at ? landing.at : {});
    fillRoom(group);
    groups.show(group);
    if (landing.kind === "new" && landing.isWindowOfItsOwn === true) {
      listAlone(group);
    }
  };
  return {
    /** A whole group to another open window, listed there as its own and up; a window's only group takes its window along. */
    groupToWindow: (group: string, windowId: string) => {
      const listed = store.get(windowTabGroupsAtom) ?? [];
      void rpcClient.window.moveTab
        .call({
          isOnlyTab: listed.every((each) => each === group),
          moving: wholeGroupStanding(store.get(windowTabsAtom), group),
          to: { id: windowId, kind: "window" },
        })
        .catch(() => ({ kind: "none" as const }))
        .then((end) => {
          settleTabMove(end);
          if (end.kind === "losesTab") {
            groups.letGo(group, open);
          }
        });
    },
    receive: (key: string, landing: GroupTabLanding) => {
      endFromElsewhere("remote");
      if (store.get(tabCarryViewAtom).kind === "incoming") {
        showTabCarryView({ kind: "row" });
      }
      const whole = groupOfWholeKey(key);
      if (whole !== undefined) {
        receiveWhole(whole, landing);
        return;
      }
      const tabUp = tabUpOfSideKey(key);
      if (tabUp !== undefined) {
        receiveSide(tabUp, landing);
        return;
      }
      const state = store.get(windowTabsAtom);
      const tab = state.tabs.find((each) => each.id === key);
      if (!tab) {
        return;
      }
      const from = tab.group;
      const groupUp = store.get(groupOnScreenAtom);
      const isOwnWindow =
        landing.kind === "new" && landing.isWindowOfItsOwn === true;
      // A window come up for the tab, on a new tab of its own making, which
      // may not be up yet in a window out of sight.
      const own = isOwnWindow ? groupUp : undefined;
      // Where in the sidebar a group of its own lands, which it fills.
      const at = landing.kind === "new" ? landing.at : undefined;
      if (
        landing.kind === "new" &&
        from !== undefined &&
        isWholeGroup(state, tab)
      ) {
        // Its group comes along whole, and the window it leaves lets go of it.
        if (at) {
          groups.place(from, at);
          fillRoom(from);
        }
        groups.showHere(from);
        if (isOwnWindow) {
          listAlone(from);
        }
      } else if (landing.kind === "group") {
        groups.moveTab(tab.id, landing.group);
        groups.show(landing.group);
      } else if (own !== undefined) {
        // The tab takes the place of the new tab the window came up on.
        const blanks = tabsIn(state, own);
        groups.moveTab(tab.id, own);
        for (const blank of blanks) {
          windowTabs.close(blank.id);
        }
        listAlone(own);
      } else if (landing.kind === "new" || groupUp === undefined) {
        const made = groups.make({
          moving: tab.id,
          ...(at ? { place: at } : {}),
        });
        if (at) {
          fillRoom(made);
        }
        if (isOwnWindow) {
          listAlone(made);
        }
      } else {
        // Among a side's tabs, or on a side's page, of the group up.
        groups.moveTab(tab.id, groupUp);
        windowTabs.moveTo({
          group: groupUp,
          id: tab.id,
          select: true,
          ...(landing.kind === "side"
            ? { side: landing.side, split: landing.split }
            : {
                side: landing.side ?? 0,
                ...(landing.index === undefined
                  ? {}
                  : { index: landing.index }),
              }),
        });
      }
    },
    toNewWindow: (id: string) => {
      moveOut(id, { kind: "new" });
    },
    /** The tab to another window that is open, as a drag let go over it would; a window's only tab takes its window's place there. */
    toWindow: (id: string, windowId: string) => {
      moveOut(id, { id: windowId, kind: "window" });
    },
  };
}
