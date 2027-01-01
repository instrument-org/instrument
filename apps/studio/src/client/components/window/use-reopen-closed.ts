import { OUTSIDE_LINKS_LABELS } from "@/shared/outside-links-list";
import { type TabId, type TabsModel } from "@/shared/tabs";
import { rpcClient } from "@/client/rpc/client";
import { mainClient } from "@/client/rpc/main-client";
import {
  type BrowserTargetId,
  browserTargetOrNull,
} from "@instrument-org/workspace/client";
import { visitIdOf } from "@/shared/window/visit-id";
import { reopeningOf } from "@/shared/window/closed-tabs";
import { useStore } from "jotai";
import { appTabCommand } from "@/shared/window/app-tab-ops";
import { appTabsAtom, recentlyClosedAtom } from "./app-tabs";
import { comesUpOverWorkedIn } from "@/shared/window/beside-chat";
import {
  groupLayoutOf,
  isHomeTab,
  reopenedTab,
} from "@/shared/window/tab-model";
import { closedInGroup, closedTabsOf } from "@/shared/window/closed-entry";
import { keptInOtherWindows } from "@/client/lib/kept-state";
import { keptTabGroupsOf, TAB_GROUPS_KEY } from "@/shared/kept-state";
import { type useOpenGroups, type useTabGroupActions } from "./tab-groups";
import { matchScreen } from "@/shared/window/window-href";
import { noteRestoredTabs } from "./restored-tabs";
import { type useWindowTabs, newScreenId, windowTabsAtom } from "./window-tabs";
import { type useWindowCloses } from "./use-window-closes";

interface ReopenOptions {
  byAgent?: boolean;
  /** What the entry holds, for one another window's list had. */
  closed?: TabsModel["recentlyClosed"][number];
  from?: string;
  isOnScreen?: boolean;
}

export function useReopenClosed({
  closingAsWritten,
  groupList,
  groups,
  windowTabs,
}: {
  closingAsWritten: ReturnType<typeof useWindowCloses>["closingAsWritten"];
  groupList: ReturnType<typeof useOpenGroups>;
  groups: ReturnType<typeof useTabGroupActions>;
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  /**
   * Whether a group gives way to what is picked in it: unpinned, its one
   * tab a new tab nobody wrote in or on the chat list's address, so nothing
   * is lost as the pick takes its place.
   */
  const givesWay = (group: string | undefined): group is string => {
    if (
      group === undefined ||
      !groupList.open.some((entry) => entry.group === group && !entry.pinned)
    ) {
      return false;
    }
    const [only, ...others] = windowTabs.allTabs.filter(
      (tab) => tab.group === group,
    );
    const closedAs = others.length === 0 ? closingAsWritten(only) : undefined;
    return (
      closedAs?.kind === "screen" &&
      (isHomeTab(closedAs) || matchScreen(closedAs.href).kind === "chats")
    );
  };
  /**
   * Brings a tab group up for a pick made in another (`from`): where that
   * one gives way (`givesWay`) and both are this window's, it closes behind
   * the pick, off the list with nothing kept to reopen.
   */
  const showGroup = (group: string, { from }: { from?: string } = {}) => {
    if (
      from !== group &&
      givesWay(from) &&
      groupList.open.some((entry) => entry.group === group)
    ) {
      groups.closeAll([from], group);
    }
    groups.show(group);
  };
  /**
   * One entry of the window's closed list back, by its id: a whole tab group
   * as a group again, its tabs on their sides; a tab into its group, up
   * there, or as a group of its own when its group has closed, listed where
   * its group was (`reopeningOf`). Picked in a group that gives way (`from`,
   * `givesWay`), what comes back takes that group's place in the list.
   *
   * One an agent asked for outside a turn the person started (`byAgent`)
   * changes nothing of what is in front:
   * the window stays on the group it shows, no other window comes forward,
   * and the keyboard stays where it is. A tab comes up on its side unless
   * that would cover the tab the person is working in (`comesUpOverWorkedIn`)
   * in a group on screen (`isOnScreen`, as main reads it, else whether this
   * window shows it), where it waits behind; a side comes back beside what is up; a group is
   * listed where it was and not shown.
   *
   * A tab or side whose group moved to another open window comes back there
   * (`reopenWhereGroupMoved` in main), and is handed to that window as
   * `closed`, off this one's list.
   */
  const reopenClosed = (id: TabId, options: ReopenOptions = {}) => {
    const { byAgent = false, closed, isOnScreen } = options;
    const entry =
      closed ?? store.get(recentlyClosedAtom).find((each) => each.id === id);
    if (!entry) {
      return;
    }
    if (closed === undefined && isGroupElsewhere(closedInGroup(entry))) {
      void rpcClient.window.reopenWhereItsGroupMoved
        .call({
          ...(byAgent && { byAgent: true }),
          entry: id,
          ...(isOnScreen !== undefined && { isOnScreen }),
        })
        .catch(() => false)
        .then((isTaken) => {
          if (!isTaken) {
            reopenHere(entry, options);
          }
        });
      return;
    }
    reopenHere(entry, options);
  };
  /** Whether another window, open or closed to come back, lists a group and this one doesn't. */
  const isGroupElsewhere = (group: string | undefined) =>
    group !== undefined &&
    !groupList.open.some((each) => each.group === group) &&
    keptInOtherWindows(TAB_GROUPS_KEY).some(
      (kept) => keptTabGroupsOf(kept)?.includes(group) === true,
    );
  const reopenHere = (
    entry: TabsModel["recentlyClosed"][number],
    { byAgent = false, from, isOnScreen }: ReopenOptions,
  ) => {
    store.set(
      appTabsAtom,
      appTabCommand("closedChanged", { added: [], forgotten: [entry.id] }),
    );
    reopenEntry(entry, {
      ...(byAgent && {
        behind: (group: string, tab: string) =>
          (isOnScreen ?? group === windowTabs.groupOnScreen) &&
          comesUpOverWorkedIn(
            groupLayoutOf(store.get(windowTabsAtom), group),
            tab,
          ),
      }),
      from,
    });
  };
  /**
   * What a closed entry holds back in the window, as `reopenClosed` says. One
   * coming back `behind` changes nothing of what is in front, and its tab
   * comes up on its side unless `behind` says it is to wait there. Answers
   * the tab group it made, where it came back as one.
   */
  const reopenEntry = (
    entry: TabsModel["recentlyClosed"][number],
    {
      behind,
      from,
    }: {
      behind?: (group: string, tab: string) => boolean;
      from?: string | undefined;
    } = {},
  ): string | undefined => {
    // A tab id is never opened twice. A page's guest went with it, and
    // comes back when the page shows, at the address it had and on the
    // history main kept, the way a launch brings a tab's page back.
    const pages: { from: BrowserTargetId; to: BrowserTargetId }[] = [];
    const reopening = reopeningOf(entry, {
      again: (tab) => {
        const reopened = reopenedTab(tab, newScreenId());
        const closedPage = browserTargetOrNull(visitIdOf(tab));
        const page = browserTargetOrNull(visitIdOf(reopened));
        if (tab.kind === "page" && closedPage !== null && page !== null) {
          pages.push({ from: closedPage, to: page });
        }
        return reopened;
      },
      isOpen: (group) =>
        groupList.open.some((each) => each.group === group) &&
        windowTabs.allTabs.some((each) => each.group === group),
    });
    if (!reopening) {
      return undefined;
    }
    // Sent ahead of the window's asks for the pages themselves.
    if (pages.length > 0) {
      void mainClient.browser.reopenPages.call(pages).catch(() => {
        // The pages come back all the same, at their addresses with no history.
      });
    }
    noteRestoredTabs(closedTabsOf(entry));
    if (reopening.kind !== "group" && behind) {
      if (reopening.kind === "side") {
        windowTabs.reopenSide({ ...reopening.placing, focused: false });
        return undefined;
      }
      const { index, tab } = reopening.placing;
      windowTabs.reopen(tab, index, { select: false });
      if (!behind(reopening.group, tab.id)) {
        windowTabs.arriveAt(tab.id, { keepsKeyboard: true });
      }
      return undefined;
    }
    if (reopening.kind !== "group") {
      if (reopening.kind === "side") {
        windowTabs.reopenSide(reopening.placing);
      } else {
        windowTabs.reopen(reopening.placing.tab, reopening.placing.index);
      }
      showGroup(reopening.group, { from });
      return undefined;
    }
    const leaving = givesWay(from) ? from : undefined;
    const made = groups.make({
      fill: (group) => {
        windowTabs.restoreGroup(
          group,
          reopening.tabs.map((each) => ({ ...each, group })),
          reopening.ups,
        );
        if (reopening.isWholeGroup && entry.sidePanel !== undefined) {
          windowTabs.setGroupOwn(group, { sidePanel: entry.sidePanel });
        }
        if (
          reopening.isWholeGroup &&
          (entry.share !== undefined || entry.sideWidth !== undefined)
        ) {
          windowTabs.setGroupOwn(group, {
            ...(entry.share === undefined ? {} : { share: entry.share }),
            ...(entry.sideWidth === undefined
              ? {}
              : { sideWidth: entry.sideWidth }),
          });
        }
        if (reopening.name !== undefined) {
          windowTabs.setGroupOwn(group, {
            name: reopening.name,
            ...(entry.namedByLink === true ? { namedByLink: true } : {}),
            ...(entry.forOutsideLinks === true
              ? { forOutsideLinks: true, name: OUTSIDE_LINKS_LABELS.group }
              : {}),
            ...(entry.namedForDraft === undefined
              ? {}
              : { namedForDraft: entry.namedForDraft }),
          });
        }
      },
      ...(behind ? { isShownHere: false } : {}),
      // A whole group goes back to the project it was in, or the root, and
      // pinned if it was.
      ...(reopening.isWholeGroup
        ? { pinned: entry.pinned === true, project: entry.project ?? null }
        : {}),
      ...(leaving === undefined
        ? reopening.place === undefined
          ? {}
          : { place: reopening.place }
        : { place: { after: leaving }, replace: true }),
    });
    const [closedTab] = closedTabsOf(entry);
    if (closedTab) {
      store.set(
        appTabsAtom,
        appTabCommand("groupCameBack", { from: closedTab.group, to: made }),
      );
    }
    if (behind) {
      // A group made out of sight is listed by no window until placed.
      groups.place(made, reopening.place ?? {});
    }
    if (leaving !== undefined) {
      groups.closeAll([leaving], made);
    }
    return made;
  };
  /**
   * What this window closed last back, unless a window or another window's
   * tab closed since, which comes back instead, the way a browser's one
   * chord brings back whatever closed last in the profile.
   */
  const reopenTab = () => {
    const [entry] = store
      .get(recentlyClosedAtom)
      .filter((each) => closedTabsOf(each).length > 0);
    void rpcClient.window.reopenClosed
      .call(entry && { after: entry.closedAt ?? 0 })
      .catch(() => false)
      .then((windowCameBack) => {
        if (entry && !windowCameBack) {
          reopenClosed(entry.id);
        }
      });
  };
  return { givesWay, reopenClosed, reopenEntry, reopenTab, showGroup };
}
