import { type CloseChord } from "@/client/atoms/tab-navigation-block";
import {
  draftsAtom,
  draftsLoadedAtom,
  removeDraftAtom,
} from "@/client/drafts/store";
import {
  closingNewChat,
  newChatBoxesAtom,
  settleMadeDraft,
} from "@/client/drafts/new-chat-box";
import { type WindowTab } from "@/shared/window/window-tab";
import { wasPagePressed } from "@/client/lib/page-keyboard";
import { emptyTabsModel, type TabsModel } from "@/shared/tabs-model";
import { freshTabId } from "@/shared/tab-actions";
import { type TabId } from "@/shared/tabs";
import { keepListening } from "@/client/lib/keep-listening";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { rpcClient } from "@/client/rpc/client";
import {
  keptOf,
  sidebarPlaceOf,
  closedOwnOf,
  withGroupClosed,
  withSideClosed,
  withTabClosed,
} from "@/shared/window/closed-tabs";
import { type ClosingWhat } from "./close-stops";
import { useDraftSavedToast } from "./use-draft-saved-toast";
import { useDiscardBeforeClosing } from "./discard-before-closing";
import { useStopBeforeClosing } from "./stop-before-closing";
import { useSetAtom, useStore } from "jotai";
import { useEffect, useEffectEvent } from "react";
import { appTabCommand } from "@/shared/window/app-tab-ops";
import { appTabsAtom } from "./app-tabs";
import {
  agentCloseKeeps,
  groupLayoutOf,
  isChatTab,
  isNewChatTab,
  pagesDrawnIn,
  pagesOfTab,
  sideIndexOf,
  tabsIn,
} from "@/shared/window/tab-model";
import { type useOpenGroups, type useTabGroupActions } from "./tab-groups";
import { windowTabGroupsAtom } from "./open-groups";
import { groupHref } from "@/shared/window/window-href";
import { type useWindowTabs, windowTabsAtom } from "./window-tabs";

export function useWindowCloses({
  groupList,
  groups,
  reopenClosed,
  windowTabs,
}: {
  groupList: ReturnType<typeof useOpenGroups>;
  groups: ReturnType<typeof useTabGroupActions>;
  /** Brings an entry of the closed list back, for the toast a close shows. */
  reopenClosed: (id: TabId) => void;
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  const removeDraft = useSetAtom(removeDraftAtom);
  const sayDraftSaved = useDraftSavedToast({ reopenClosed });
  /** A close onto the window's closed list, as `close` puts it on an empty one; a close that keeps nothing puts nothing there. Answers the entries it made. */
  const listClosed = (close: (closed: TabsModel) => TabsModel) => {
    const { recentlyClosed: added } = close(emptyTabsModel());
    if (added.length > 0) {
      store.set(
        appTabsAtom,
        appTabCommand("closedChanged", { added, forgotten: [] }),
      );
    }
    return added;
  };
  /** Where a group is listed in this window's sidebar, for a closed entry to list it there again. */
  const listedPlaceOf = (group: string) =>
    sidebarPlaceOf(store.get(windowTabGroupsAtom) ?? [], group);
  /**
   * A group onto the window's closed list whole, as it stands now, so
   * Shift+Cmd+T brings it back as it was, where `keeps` says so of its tabs
   * as they are kept; a group of only blank new tabs leaves nothing to bring
   * back. Answers the entry it made, if any.
   */
  const listClosedGroup = (
    group: string,
    keeps: (kept: WindowTab[]) => boolean,
  ) => {
    const state = store.get(windowTabsAtom);
    const kept = keptOf(tabsIn(state, group), closingAsWritten);
    if (kept.length === 0 || !keeps(kept)) {
      return [];
    }
    const own = state.groups?.[group];
    return listClosed((current) =>
      withGroupClosed(current, groupLayoutOf(state, group), kept, {
        id: freshTabId(),
        ...closedOwnOf(own),
        pathname: groupHref(group),
        project: groupList.open.find((entry) => entry.group === group)?.project,
        sidebarPlace: listedPlaceOf(group),
      }),
    );
  };
  // Closing a group stops none of its chats here: the person's close has
  // stopped them once asked (`askToCloseGroups`), and an agent's leaves them
  // working. With `keep`, the group a row's menu asked from, which the
  // window moves to. Answers the entries it put on the closed list.
  /** Whether the person pressed in a page a tab shows, a file tab's drawn page included. */
  const personPressed = (tab: WindowTab) =>
    pagesOfTab(tab, pagesDrawnIn(store.get(windowTabsAtom).tabs)).some(
      wasPagePressed,
    );
  const closeGroups = (
    closed: readonly string[],
    keep?: string,
    { byAgent = false }: { byAgent?: boolean } = {},
  ): TabId[] => {
    // An agent's close of a group of only agents' own tabs
    // (`agentCloseKeeps`) the person has not pinned leaves nothing to bring
    // back.
    const entries = closed.flatMap((group) =>
      listClosedGroup(group, (kept) => {
        const isPinned =
          store.get(windowTabsAtom).groups?.[group]?.pinned === true;
        return !byAgent || isPinned || agentCloseKeeps(kept, personPressed);
      }),
    );
    if (!byAgent) {
      sayDraftSaved(entries);
    }
    if (keep === undefined) {
      for (const group of closed) {
        groups.close(group, groupList.open);
      }
    } else {
      groups.closeAll(closed, keep);
    }
    return entries.map((entry) => entry.id);
  };
  /**
   * A new chat's tab as it closes, at the address of the draft words typed
   * a moment before make, so it can be reopened with them as one closed a
   * moment later can. A draft emptied of everything is thrown away here
   * rather than left for the next launch's sweep (`closingNewChat`).
   */
  const closingAsWritten = (tab: undefined | WindowTab) => {
    const made = tab && settleMadeDraft(store, tab.id);
    // Before main has read the drafts, every draft looks gone.
    if (tab?.kind !== "screen" || !store.get(draftsLoadedAtom)) {
      return tab;
    }
    const closing = closingNewChat(
      { boxes: store.get(newChatBoxesAtom), drafts: store.get(draftsAtom) },
      { href: tab.href, made, tabId: tab.id },
    );
    if (closing.emptied !== undefined) {
      void removeDraft(closing.emptied);
    }
    return closing.href === tab.href ? tab : { ...tab, href: closing.href };
  };
  // A group's tab closed goes on the window's closed list, with the window's
  // own tabs, so Shift+Cmd+T brings it back; an agent's close of its own
  // scratch tab leaves it off (`agentCloseKeeps`).
  const requestClose = (
    id: string,
    {
      byAgent = false,
      up,
    }: {
      byAgent?: boolean;
      /** The tab that comes up in its place, where a step back named it. */
      up?: string;
    } = {},
  ) => {
    // As they stand now, with any opened since the window last rendered.
    const { tabs } = store.get(windowTabsAtom);
    const tab = tabs.find((each) => each.id === id);
    const closedAs = closingAsWritten(tab);
    // A group's last tab closes the group, but an agent's close never ends
    // one the person pinned, which gets a new tab.
    const isKept = byAgent && tab !== undefined && groups.keepPinned(tab);
    if (
      !isKept &&
      tab?.group !== undefined &&
      groupList.open.some((entry) => entry.group === tab.group) &&
      tabs.every((each) => each.group !== tab.group || each.id === id)
    ) {
      closeGroups([tab.group], undefined, { byAgent });
      return;
    }
    if (
      tab?.group !== undefined &&
      closedAs &&
      (!byAgent || agentCloseKeeps([closedAs], personPressed))
    ) {
      const { group } = tab;
      const entries = listClosed((current) =>
        withTabClosed(current, windowTabs.layoutOf(group), closedAs, {
          id: freshTabId(),
          pathname: groupHref(group),
          sidebarPlace: listedPlaceOf(group),
        }),
      );
      if (!byAgent) {
        sayDraftSaved(entries);
      }
    }
    windowTabs.close(id, up === undefined ? {} : { up });
  };
  /**
   * The whole side a tab stands on closed, onto the window's closed list as
   * one entry that brings the side back; a group of one side closes whole.
   */
  const closeSideOf = (id: string) => {
    const tab = windowTabs.allTabs.find((each) => each.id === id);
    if (tab?.group === undefined) {
      return;
    }
    const { group } = tab;
    const layout = windowTabs.layoutOf(group);
    const side = sideIndexOf(layout, id);
    if (side === undefined || layout.sides.length < 2) {
      closeGroups([group]);
      return;
    }
    const kept = keptOf(layout.sides[side]?.tabs ?? [], closingAsWritten);
    const entries = listClosed((current) =>
      withSideClosed(current, layout, side, kept, {
        id: freshTabId(),
        pathname: groupHref(group),
        sidebarPlace: listedPlaceOf(group),
      }),
    );
    sayDraftSaved(entries);
    windowTabs.closeSide(group, side);
  };
  // The person's closes ask first when a file's changes could not be saved
  // (`useDiscardBeforeClosing`), then when they stop a chat at work or waiting
  // (`useStopBeforeClosing`); an agent's own closes ask no one. A close runs
  // once answered, so it reaches the closers as they stand then.
  const discarding = useDiscardBeforeClosing();
  const stopping = useStopBeforeClosing();
  const askToClose = (
    tabs: readonly WindowTab[],
    what: ClosingWhat,
    close: () => void,
    chord?: CloseChord,
  ) => {
    discarding.ask(
      tabs.map((tab) => tab.id),
      (discard) => {
        stopping.ask(
          tabs,
          what,
          () => {
            discard();
            close();
          },
          undefined,
          chord,
        );
      },
    );
  };
  const closers = useSteadyCallbacks({
    closeGroups,
    closeSideOf,
    requestClose,
  });
  const tabsOfGroups = (closing: readonly string[]) =>
    windowTabs.allTabs.filter(
      (tab) => tab.group !== undefined && closing.includes(tab.group),
    );
  const askToCloseGroups = (
    closing: string[],
    keep?: string,
    chord?: CloseChord,
  ) => {
    askToClose(
      tabsOfGroups(closing),
      "group",
      () => {
        closers.closeGroups(closing, keep);
      },
      chord,
    );
  };
  const askToCloseTab = (
    id: string,
    { chord, ...options }: { chord?: CloseChord; up?: string } = {},
  ) => {
    askToClose(
      windowTabs.allTabs.filter((tab) => tab.id === id),
      "tab",
      () => {
        closers.requestClose(id, options);
      },
      chord,
    );
  };
  /**
   * Closes a tab of the group for links as a link takes its place: a chat's
   * with the chat left at work, and a new chat's with its draft saved; any
   * other as the person's close does.
   */
  const closeForLink = (tab: WindowTab) => {
    if (isChatTab(tab) || isNewChatTab(tab)) {
      closers.requestClose(tab.id);
    } else {
      askToCloseTab(tab.id);
    }
  };
  const askToCloseSide = (id: string, chord?: CloseChord) => {
    const group = windowTabs.allTabs.find((tab) => tab.id === id)?.group;
    const layout = group === undefined ? undefined : windowTabs.layoutOf(group);
    const side = layout && sideIndexOf(layout, id);
    const sideTabs =
      layout && side !== undefined && layout.sides.length > 1
        ? (layout.sides[side]?.tabs ?? [])
        : tabsOfGroups(group === undefined ? [] : [group]);
    askToClose(
      sideTabs,
      "split",
      () => {
        closers.closeSideOf(id);
      },
      chord,
    );
  };
  // Closing the window, which main asks about before it goes: every file
  // open in it, and every chat in its tab groups.
  const askToCloseWindow = useEffectEvent(
    () =>
      new Promise<boolean>((resolve) => {
        discarding.ask(
          "all",
          (discard) => {
            void stopping
              .askForWindow(
                tabsOfGroups(groupList.open.map((entry) => entry.group)),
              )
              .then((isClosing) => {
                if (isClosing) {
                  discard();
                }
                resolve(isClosing);
              });
          },
          () => {
            resolve(false);
          },
        );
      }),
  );
  useEffect(() => window.api.onCloseAsked?.(askToCloseWindow), []);
  // A tab an extension closed, closed as the person's own close does.
  const closePageAsked = useEffectEvent(
    ({ targetId }: { targetId: string }) => {
      if (windowTabs.allTabs.some((tab) => tab.id === targetId)) {
        askToCloseTab(targetId);
      }
    },
  );
  useEffect(() => {
    const controller = new AbortController();
    void keepListening({
      onEach: closePageAsked,
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.closePage.call(undefined, { signal }),
    });
    return () => {
      controller.abort();
    };
  }, []);
  return {
    askToCloseGroups,
    askToCloseSide,
    askToCloseTab,
    closeForLink,
    closingAsWritten,
    discarding,
    stopping,
  };
}
