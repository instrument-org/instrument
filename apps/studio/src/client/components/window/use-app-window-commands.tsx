import type { ScreenNames } from "./screen-presentation";
import { groupTitleOf } from "./group-leads";
import { InstrumentLead } from "@/client/components/toast-brand-leads";
import { showScreenFieldWithKeyboard } from "@/client/lib/screen-fields";
import { keyboardSide } from "@/client/lib/keyboard-place";
import {
  APP_NAME,
  isWebAddress,
  OUTSIDE_FILES_MAX,
} from "@instrument-org/shared";
import { type WindowTab } from "@/shared/window/window-tab";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import { SCREENS } from "@/shared/instrument-screens";
import { isUpdateOnItsWay } from "@/client/hooks/use-sidebar-alert";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { focusHomeIn } from "@/client/lib/keyboard-home";
import { TabIdSchema } from "@/shared/tabs";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useStore } from "jotai";
import { useRef, useState } from "react";
import { appTabsAtom, groupOfHref } from "./app-tabs";
import { type useAppTabs } from "./use-app-tabs";
import { newTabHrefOn, pickKeepsTab } from "@/shared/window/beside-chat";
import { OUTSIDE_LINKS_LABELS } from "@/shared/outside-links-list";
import { editField } from "./omnibar-field";
import { type BrowserTabsHandle } from "./browser-tabs";
import {
  besideOf,
  isChatTab,
  linkJoins,
  outsideLinksGroupIn,
  projectsGroupIn,
  selectedTabIn,
  tabShowing,
  tabsIn,
} from "@/shared/window/tab-model";
import { askForSecondClose, pinnedGroupCloses } from "./pinned-group-close";
import { sidebarRowOrderAtom, tabAtChord } from "./held-chord-hints";
import { type useDrafts } from "./use-drafts";
import { type useOpeners } from "./use-openers";
import { type useWindowSteps } from "./use-tab-steps";
import { type useGuideCommands } from "./use-guide-commands";
import { useWindowCommands } from "./use-window-commands";
import {
  projectWellsAtom,
  sidebarRows,
  unpinnedWellsAtom,
} from "./project-wells";
import { isGroupScreenHref } from "./group-screen";
import { type useGroupTabMoves } from "./tab-drag";
import {
  type useOpenGroups,
  type useTabGroupActions,
  groupAlong,
} from "./tab-groups";
import { windowTabGroupsAtom } from "./open-groups";
import { chatOfHref } from "@/shared/window/window-href";
import {
  type useWindowTabs,
  groupOnScreenAtom,
  newScreenId,
  windowTabsAtom,
} from "./window-tabs";
import {
  type GroupArrival,
  groupArrivalAtom,
  outsideArrival,
  washArrival,
} from "./group-arrival";
import { flashStripTab, flashStripTabOnceDrawn } from "./tab-strip";
import { chatsAskOf, showChatsInPanel } from "./chats-ask";
import { type useSidePanel } from "./side-panel-state";
import { type useWindowCloses } from "./use-window-closes";
import { type useReopenClosed } from "./use-reopen-closed";

/**
 * The caret into the address field of the tab up on the side with the
 * keyboard, with what is in it selected: a chat's comes up for it, and a new
 * tab, which has none, takes it in its own box.
 */
function focusField() {
  const side = keyboardSide();
  const field = (side ?? document).querySelector<HTMLInputElement>(
    "[data-app-tab-active] [data-tab-location] input",
  );
  if (field) {
    editField(field);
    field.select();
  } else if (!showScreenFieldWithKeyboard() && side) {
    focusHomeIn(side);
  }
}

// A group's tab brought up for something from outside, lit once its group
// is drawn.
export function lightTab(tab: undefined | WindowTab) {
  if (tab) {
    flashStripTabOnceDrawn(tab.id);
  }
}

/** Whether what is being put up came from outside the app (`putUnlit`). */
let isPuttingUnlit = false;

/**
 * Puts up what a link or files from outside the app asked for, which washes
 * (`washArrival`) in place of the light a tab brought up otherwise takes.
 */
function putUnlit(put: () => void) {
  isPuttingUnlit = true;
  try {
    put();
  } finally {
    isPuttingUnlit = false;
  }
}

/** Lights a tab brought up (`lightTab`), unless it came from outside the app. */
function light(tab: undefined | WindowTab) {
  if (!isPuttingUnlit) {
    lightTab(tab);
  }
}

/** Something a link names, on the side the link put it, if any. */
interface SidedHref {
  href: string;
  side: 0 | 1 | undefined;
}

/** What a link names, in the order it opens. */
function sidedHrefs({
  hrefs,
  left = [],
  right = [],
}: {
  hrefs: readonly string[];
  left?: readonly string[] | undefined;
  right?: readonly string[] | undefined;
}): SidedHref[] {
  return [
    ...hrefs.map((href) => ({ href, side: undefined })),
    ...left.map((href) => ({ href, side: 0 as const })),
    ...right.map((href) => ({ href, side: 1 as const })),
  ];
}

/** The side each thing goes on in a group a link fills: the one it names, or the one side where the right's are all there is. */
function onOneSide(asked: readonly SidedHref[]) {
  const onLeft = asked.some(({ side }) => side !== 1);
  return (side?: 0 | 1): 0 | 1 => (onLeft ? (side ?? 0) : 0);
}

type Closes = ReturnType<typeof useWindowCloses>;
type Reopens = ReturnType<typeof useReopenClosed>;

/** What the window does for each command its menu and chords send. */
export function useAppWindowCommands({
  appTabs,
  askToCloseGroups,
  askToCloseSide,
  askToCloseTab,
  browser,
  draftFromLink,
  groupList,
  groupTabMoves,
  guides,
  groupUp,
  groups,
  isReady,
  names,
  openPage,
  openScreen,
  projects,
  reopenClosed,
  reopenTab,
  setSidebarOpen,
  sidePanel,
  tabsLeftToRight,
  windowSteps,
  windowTabs,
}: {
  appTabs: ReturnType<typeof useAppTabs>;
  askToCloseGroups: Closes["askToCloseGroups"];
  askToCloseSide: Closes["askToCloseSide"];
  askToCloseTab: Closes["askToCloseTab"];
  browser: BrowserTabsHandle | null;
  draftFromLink: ReturnType<typeof useDrafts>["draftFromLink"];
  groupList: ReturnType<typeof useOpenGroups>;
  groupTabMoves: ReturnType<typeof useGroupTabMoves>;
  guides: ReturnType<typeof useGuideCommands>;
  groupUp: string | undefined;
  groups: ReturnType<typeof useTabGroupActions>;
  isReady: boolean;
  names: ScreenNames;
  openPage: ReturnType<typeof useOpeners>["openPage"];
  openScreen: ReturnType<typeof useOpeners>["openScreen"];
  projects: Parameters<typeof sidebarRows>[0]["projects"];
  reopenClosed: Reopens["reopenClosed"];
  reopenTab: Reopens["reopenTab"];
  setSidebarOpen: (update: (isOpen: boolean) => boolean) => void;
  sidePanel: ReturnType<typeof useSidePanel>;
  tabsLeftToRight: () => WindowTab[];
  windowSteps: ReturnType<typeof useWindowSteps>;
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  // Something from outside the app that a tab already shows comes up there
  // and lights that tab, since a switch alone, or no change at all when the
  // tab was already up, is easy to miss.
  const showFromOutside = (href: string): boolean => {
    if (!appTabs.selectShowing(href)) {
      return false;
    }
    const shown = store.get(appTabsAtom).selectedId;
    if (shown) {
      flashStripTab(shown);
    }
    return true;
  };
  /**
   * The groups by the sidebar's rows, in its order, as the group chords and
   * the steps to the next and previous group count them: as the sidebar
   * shows them, or as it would while it is put away.
   */
  const rowsHere = () =>
    store.get(sidebarRowOrderAtom) ??
    sidebarRows({
      groupUp,
      open: groupList.open,
      projects,
      projectsGroup: projectsGroupIn(
        { groups: windowTabs.groupOwn },
        store.get(windowTabGroupsAtom) ?? [],
      ),
      shownAt: (group) => windowTabs.groupOwn[group]?.shownAt,
      unpinnedWells: store.get(unpinnedWellsAtom),
      wells: store.get(projectWellsAtom),
    }).order;
  // What a link names put in a group: each tab right after the last one put
  // on its side, waiting behind the first the link opened there. Answers the
  // tabs they are in.
  const placeAll = (
    group: string,
    asked: readonly SidedHref[],
    sideOf: (side?: 0 | 1) => 0 | 1,
  ) => {
    const after = new Map<0 | 1, string | undefined>(
      ([0, 1] as const).map((side) => [
        side,
        windowTabs.layoutOf(group).sides[side]?.tabs.at(-1)?.id,
      ]),
    );
    const firsts = new Map<0 | 1, string>();
    const opened = new Map<0 | 1, string>();
    const shown = asked.map(({ href, side: named }) => {
      const side = sideOf(named);
      const showing = tabShowing(store.get(windowTabsAtom), [group], href, {
        exact: true,
      });
      const first = opened.get(side);
      const at = {
        after: after.get(side),
        group,
        side,
        ...(first === undefined
          ? {}
          : {
              behind: true,
              from: { reason: "asked" as const, tab: first },
            }),
      };
      const id =
        showing?.id ??
        (isWebAddress(href)
          ? browser?.open(href, at)
          : windowTabs.openScreen(href, at));
      if (id !== undefined) {
        if (showing === undefined) {
          after.set(side, id);
          opened.set(side, first ?? id);
        }
        if (!firsts.has(side)) {
          firsts.set(side, id);
        }
      }
      return id;
    });
    // The left side's first last, so the keyboard ends up there.
    for (const side of [1, 0] as const) {
      const first = firsts.get(side);
      if (first !== undefined) {
        windowTabs.arriveAt(first);
      }
    }
    return shown.filter((id) => id !== undefined);
  };
  /** The tab of a group showing what a link names: a page at just that address, or a screen. */
  const linkTabIn = (group: string, href: string) => {
    const open = store.get(windowTabsAtom);
    return isWebAddress(href)
      ? open.tabs.find(
          (tab) =>
            tab.group === group && tab.kind === "page" && tab.url === href,
        )
      : tabShowing(open, [group], href, { exact: true });
  };
  /**
   * Brings up the first thing a link names in the group for links, and
   * answers its tab: the one there showing it, else the tab up, or another
   * of the tabs that may be replaced, where Back returns to what it showed,
   * else a tab across from the chat that is all the group has.
   */
  const leadForLink = ({
    first,
    group,
    replaceable,
  }: {
    first: string;
    group: string;
    replaceable: readonly WindowTab[];
  }): string | undefined => {
    const shown = linkTabIn(group, first);
    if (shown !== undefined) {
      windowTabs.arriveAt(shown.id);
      return shown.id;
    }
    const isWebPage = isWebAddress(first);
    const up = selectedTabIn(store.get(windowTabsAtom), group);
    const inPlaceOf =
      replaceable.find((tab) => tab.id === up?.id) ?? replaceable[0];
    if (inPlaceOf !== undefined) {
      if (!isWebPage) {
        windowTabs.visitHref(inPlaceOf.id, first);
      } else if (inPlaceOf.kind === "page") {
        browser?.navigateTab(inPlaceOf.id, first);
      } else {
        browser?.pageInPlaceOf(inPlaceOf, first);
      }
      windowTabs.arriveAt(inPlaceOf.id);
      return inPlaceOf.id;
    }
    if (up === undefined) {
      return undefined;
    }
    const ask = { from: { kind: "besideTab" as const, tab: up.id } };
    if (isWebPage) {
      openPage(first, ask);
    } else {
      openScreen(first, ask);
    }
    return besideOf(store.get(windowTabsAtom), up.id)?.id;
  };
  const checkForUpdates = useMutation(
    rpcClient.preferences.checkForUpdates.mutationOptions(),
  );
  // Only the kind of status: a download's progress would draw the shell again on every tick.
  const { data: updateStatus } = useQuery({
    ...rpcClient.updates.live.status.experimental_liveOptions(),
    select: (status) => status?.type,
  });
  const [pinnedCloses] = useState(pinnedGroupCloses);
  // The group on screen as the window's address names it, which changes as
  // a group is asked for, before its screen is drawn; undefined while the
  // address is one the window has yet to place in a group (a new draft).
  const groupNow = () => {
    const href = appTabs.activeRouter?.history.location.href;
    return href === undefined
      ? store.get(groupOnScreenAtom)
      : groupOfHref(href);
  };
  const lastOutsideAt = useRef<number | undefined>(undefined);
  const markArrival = (arrival: GroupArrival) => {
    store.set(groupArrivalAtom, arrival);
  };
  useWindowCommands(
    {
      back: () => {
        windowSteps.go("back");
      },
      // The tab up on the side with the keyboard in the group on screen; the
      // group's last tab closes the group with it, which Shift+Cmd+T and
      // Activity bring back. A held key closes only the group's other tabs.
      closeTab: (heldIn) => {
        const group = groups.groupUp();
        if (group === undefined) {
          return undefined;
        }
        const state = store.get(windowTabsAtom);
        const up = selectedTabIn(state, group);
        const others = tabsIn(state, group).filter((tab) => tab.id !== up?.id);
        if (heldIn !== undefined) {
          if (heldIn !== group || up === undefined || others.length === 0) {
            return undefined;
          }
          askToCloseTab(up.id, { chord: "closeTab" });
          return others.length > 1 ? group : undefined;
        }
        // A pinned group closes on a second press, as a browser's pinned tab does.
        if (
          state.groups?.[group]?.pinned === true &&
          others.length === 0 &&
          !pinnedCloses(group, Date.now())
        ) {
          askForSecondClose(
            state.groups[group].name ??
              groupTitleOf(
                windowTabs.layoutOf(group),
                windowTabs.groupOwn[group]?.lead,
                names,
              ),
          );
          return undefined;
        }
        if (up === undefined) {
          askToCloseGroups([group], undefined, "closeTab");
          return undefined;
        }
        askToCloseTab(up.id, { chord: "closeTab" });
        return others.length > 0 ? group : undefined;
      },
      forward: () => {
        windowSteps.go("forward");
      },
      focusSide: (side) => {
        const group = windowTabs.groupOnScreen;
        if (
          group !== undefined &&
          windowTabs.layoutOf(group).sides[side] !== undefined
        ) {
          windowTabs.focusSide(group, side);
        }
      },
      // ⌘N's group settles in as one from outside does, and washes nothing:
      // the person asked for it here.
      newChat: () => {
        const before = groupNow();
        groups.openNew();
        markArrival({
          at: performance.now(),
          before,
          group: groupNow(),
          kind: "new",
          settles: true,
        });
      },
      newChatFromLink: draftFromLink,
      guideOpen: guides.guideOpen,
      guideStart: guides.guideStart,
      guideTakeOut: guides.guideTakeOut,
      // A group a link or files from outside the app bring up settles in and
      // its row washes as it comes up (`GroupView`); links in a row only
      // wash, and one into the group on screen washes its row and the tab it
      // brought up at once (`outsideArrival`).
      fromOutside: (put) => {
        const before = groupNow();
        putUnlit(put);
        const after = groupNow();
        const now = performance.now();
        const arrival = outsideArrival({
          after,
          before,
          lastAt: lastOutsideAt.current,
          now,
        });
        lastOutsideAt.current = now;
        if (arrival !== "intoGroupOnScreen") {
          markArrival({
            at: now,
            before,
            group: after,
            kind: "outside",
            settles: arrival === "settles",
          });
          return;
        }
        if (after !== undefined) {
          const tab = selectedTabIn(store.get(windowTabsAtom), after);
          washArrival(after, tab === undefined ? undefined : tab.id);
        }
      },
      newTab: () => {
        groups.newTab();
      },
      // What arrives from outside the app comes up in the tab already showing
      // it, however far that tab has walked within it, and in a tab of its
      // own where none does. Main has already picked this window as the one
      // showing it, or the one in front where none does.
      notOpened: (count) => {
        toast(
          count === 1
            ? "1 more file didn’t open"
            : `${count} more files didn’t open`,
          {
            description: `A link opens up to ${OUTSIDE_FILES_MAX} files at a time.`,
          },
        );
      },
      pageNotOpened: (host, why) => {
        if (why === "noAnswer") {
          toast.error(`${host} didn’t answer`, {
            description: "Try the link again in a moment.",
          });
        } else {
          toast.error(`Couldn’t save the page from ${host}`, {
            description: "Check that your Downloads folder has room.",
          });
        }
      },
      // A link's check runs as the person's own, so the toast that follows
      // every check they ask for follows it too. A copy already on the
      // release the link names checks nothing and says so.
      checkForUpdates: (version) => {
        checkForUpdates.mutate(
          version === undefined ? undefined : { version },
          {
            onSuccess: (result) => {
              if (result === undefined || version === undefined) {
                return;
              }
              toast.success(`${APP_NAME} is up to date`, {
                lead: <InstrumentLead />,
                line: `Version ${result.installed}`,
              });
            },
          },
        );
      },
      // Fixed words: the link's own are in no toast, since a site can send
      // one with no click at all. A newer version is named only where one is
      // on its way and the link leads with a noun this build doesn't know,
      // the one kind a later build may have added; a link an agent guessed
      // opens in no version. Otherwise Report sends the link's shape alone,
      // since a link from the website or an agent that doesn't open is ours
      // to fix.
      linkNotOpened: (unknownNoun, shape) => {
        if (!unknownNoun || !isUpdateOnItsWay(updateStatus)) {
          toast.error("Couldn’t open this link", {
            action: {
              label: "Report",
              onClick: () => {
                openReportDialog(
                  feedbackReport({
                    surface: "outside-link",
                    tag: "bug",
                    writeup: {
                      text: `Instrument couldn’t open a link shaped like ${shape}.`,
                      title: "A link didn’t open",
                    },
                  }),
                );
              },
            },
            description: `If this link came from the ${APP_NAME} team, please report it.`,
          });
          return;
        }
        toast.error("Couldn’t open this link", {
          action: {
            label: "Check for updates",
            onClick: () => {
              checkForUpdates.mutate();
            },
          },
          description: "A newer version of Instrument may open it.",
        });
      },
      // One thing from outside the app comes up in the tab of this window's
      // groups already showing it, lit so the eye lands on it, and otherwise
      // is a tab group of its own at the top of the list.
      openFile: (hostPath, placeInPage) => {
        light(
          groups.showOrMake(
            fileHref(
              hostPath,
              placeInPage === undefined ? {} : { place: placeInPage },
            ),
          ),
        );
      },
      // Several at once are always one new group, a tab each in the order
      // handed over, on one side, with the first up, even where a tab already
      // shows one of them; what a link put on a side goes there, each side's
      // first up. A link that names a group joins this window's group a
      // link gave that name (`linkJoins`), the one up last of several: each tab not in it yet goes
      // on its side, or at the end of the right side, or of its one side,
      // and the first of them comes up and lights, the group keeping its
      // place. A web page never joins a group with a chat in it, where the
      // chat's agent would have it in front of it: the tabs make a group of
      // their own under the name. A link that names a project prefers the
      // group with that name in it, and a group it makes is in it.
      openGroup: ({
        group: groupName,
        hrefs,
        left = [],
        project,
        right = [],
      }) => {
        const asked = sidedHrefs({ hrefs, left, right });
        const hasPage = asked.some(({ href }) => isWebAddress(href));
        const inLinkProject = (group: string) =>
          windowTabs.groupOwn[group]?.project === project ? 1 : 0;
        const open = store.get(windowTabsAtom);
        const joined =
          groupName === undefined
            ? undefined
            : (store.get(windowTabGroupsAtom) ?? [])
                .filter((group) =>
                  linkJoins(windowTabs.groupOwn[group], groupName),
                )
                .filter(
                  (group) =>
                    !hasPage ||
                    !open.tabs.some(
                      (tab) => tab.group === group && isChatTab(tab),
                    ),
                )
                .toSorted(
                  (a, b) =>
                    inLinkProject(b) - inLinkProject(a) ||
                    (windowTabs.groupOwn[b]?.shownAt ?? 0) -
                      (windowTabs.groupOwn[a]?.shownAt ?? 0),
                )[0];
        if (joined !== undefined) {
          const sides = windowTabs.layoutOf(joined).sides.length;
          const [first] = placeAll(
            joined,
            asked,
            (side) => side ?? (sides > 1 ? 1 : 0),
          );
          groups.show(joined);
          if (first !== undefined) {
            light(
              store.get(windowTabsAtom).tabs.find((tab) => tab.id === first),
            );
          }
          return;
        }
        groups.make({
          fill: (group) => {
            if (groupName !== undefined || project !== undefined) {
              windowTabs.setGroupOwn(group, {
                ...(groupName === undefined
                  ? {}
                  : { name: groupName, namedByLink: true }),
                ...(project === undefined ? {} : { project }),
              });
            }
            placeAll(group, asked, onOneSide(asked));
          },
        });
      },
      // What a link names, where such links are listed, becomes all the one
      // group for links shows, even where a tab elsewhere shows it. One side
      // of things: the first in the tab there already showing it, or else in
      // the place of the page up, where Back returns to that page, and each
      // other in a tab behind it. Things a link put on sides are laid out as
      // `openGroup` lays them out. The group's other tabs close, but for a
      // chat's or a new chat written in (`pickKeepsTab`), which keeps its
      // place, and the link opens across from one that is all there is.
      openOutsideLink: (ask) => {
        const asked = sidedHrefs(ask);
        const [first, ...others] = asked.map(({ href }) => href);
        if (first === undefined) {
          return;
        }
        const state = store.get(windowTabsAtom);
        const group = outsideLinksGroupIn(
          state,
          store.get(windowTabGroupsAtom) ?? [],
          { isWebPage: asked.some(({ href }) => isWebAddress(href)) },
        );
        const before = group === undefined ? [] : tabsIn(state, group);
        if (group === undefined || before.length === 0) {
          groups.make({
            fill: (made) => {
              windowTabs.setGroupOwn(made, {
                forOutsideLinks: true,
                name: OUTSIDE_LINKS_LABELS.group,
              });
              placeAll(made, asked, onOneSide(asked));
            },
          });
          return;
        }
        const replaceable = before.filter((tab) => !pickKeepsTab(tab, "inApp"));
        const filled = new Set<string | undefined>();
        if (asked.some(({ side }) => side !== undefined)) {
          for (const id of placeAll(group, asked, onOneSide(asked))) {
            filled.add(id);
          }
        } else {
          const lead = leadForLink({ first, group, replaceable });
          filled.add(lead);
          let after = lead;
          for (const href of others) {
            const shown = linkTabIn(group, href);
            // The first thing's tab may still read as what it showed before.
            if (shown !== undefined && shown.id !== lead) {
              after = shown.id;
            } else {
              const at = {
                ...(after === undefined ? {} : { after }),
                behind: true,
                ...(lead === undefined
                  ? {}
                  : { from: { reason: "asked" as const, tab: lead } }),
                group,
              };
              after =
                (isWebAddress(href)
                  ? browser?.open(href, at)
                  : windowTabs.openScreen(href, at)) ?? after;
            }
            filled.add(after);
          }
        }
        groups.show(group);
        for (const { id } of replaceable) {
          if (!filled.has(id)) {
            askToCloseTab(id);
          }
        }
      },
      openScreen: (href) => {
        const chat = chatOfHref(href);
        // The chat list is the side panel of the group up.
        const chats = chatsAskOf(href);
        if (chats) {
          showChatsInPanel(chats);
        } else if (chat !== undefined) {
          const open = windowTabs.chatTab(chat);
          groups.revealChat(chat);
          light(open);
        } else if (isGroupScreenHref(href)) {
          light(groups.showOrMake(href));
        } else {
          openScreen(href);
        }
      },
      // A group this window has open comes up, and so does a tab here
      // showing what the address shows.
      listChat: groups.listChat,
      listGettingStarted: groups.listGettingStarted,
      showTab: (href) => {
        const group = groupOfHref(href);
        if (
          group !== undefined &&
          store.get(windowTabGroupsAtom)?.includes(group)
        ) {
          groups.show(group);
          return true;
        }
        return showFromOutside(href);
      },
      // The tab up in the group, to a group and a window of its own, as
      // dragging it off the window does.
      moveTabToNewWindow: () => {
        const up = windowTabs.active;
        if (up) {
          groupTabMoves.toNewWindow(up.id);
        }
      },
      // A new tab on the other side of the group on screen, after the tab
      // up there, with the keyboard, as its tabs' menus' New Tab in Split;
      // where the group has one side, it becomes the right side. A group
      // that only ever shows one page has no split: New opens a group.
      newTabInSplit: () => {
        const group = windowTabs.groupOnScreen;
        if (group === undefined) {
          return;
        }
        if (windowTabs.groupOwn[group]?.showsOnly !== undefined) {
          groups.openNew();
          return;
        }
        const layout = windowTabs.layoutOf(group);
        const other = layout.focused === 1 ? 0 : 1;
        const upThere = layout.sides[other]?.up;
        windowTabs.openIn(
          {
            group,
            href: newTabHrefOn(store.get(windowTabsAtom), group, other),
            id: newScreenId(),
            kind: "screen",
          },
          {
            from: { reason: "newTab" },
            group,
            select: true,
            side: other,
            ...(upThere === undefined ? {} : { after: upThere }),
          },
        );
      },
      // The side with the keyboard of the group on screen closed whole, as
      // its strip's Close Split does; nothing where the group has one side.
      closeSplit: () => {
        const group = windowTabs.groupOnScreen;
        if (group === undefined) {
          return;
        }
        const layout = windowTabs.layoutOf(group);
        const first = layout.sides[layout.focused]?.tabs[0];
        if (layout.sides.length === 2 && first) {
          askToCloseSide(first.id, "closeSplit");
        }
      },
      // The tab group on screen closed, asking first when a chat in it is
      // working, as its row's Close Tab Group does.
      closeGroup: () => {
        const group = windowTabs.groupOnScreen;
        if (group !== undefined) {
          askToCloseGroups([group], undefined, "closeGroup");
        }
      },
      receiveGroupTab: groupTabMoves.receive,
      reopenClosed: (entry, options) => {
        reopenClosed(TabIdSchema.parse(entry), options);
      },
      reopenTab,
      search: focusField,
      // Every chat, open or not, in the side panel with the caret in its search.
      searchChats: () => {
        showChatsInPanel({ focus: true });
      },
      showActivity: () => {
        openBuiltInPage(SCREENS.activity.href);
      },
      showBookmarks: () => {
        openBuiltInPage(SCREENS.bookmarks.href);
      },
      // The tab chords step the tabs of the group up, as a browser's step
      // its strip, across both sides and round from either end.
      selectRelative: (direction) => {
        const { active } = windowTabs;
        const groupTabs = tabsLeftToRight();
        const at = groupTabs.findIndex((tab) => tab.id === active?.id);
        const next =
          groupTabs[(at + direction + groupTabs.length) % groupTabs.length];
        if (next) {
          windowTabs.select(next.id);
        }
      },
      // Cmd+1 to Cmd+8 by place, and Cmd+9 the last.
      selectTab: (index) => {
        const next = tabAtChord(tabsLeftToRight(), index);
        if (next) {
          windowTabs.select(next.id);
        }
      },
      // Control+1 to Control+9 (Alt off the Mac): the sidebar's rows by
      // place, as it shows them, a folded well's head counting once.
      selectGroup: (index) => {
        const next = rowsHere()[index - 1];
        if (next !== undefined) {
          groups.show(next);
        }
      },
      toggleSidebar: () => {
        setSidebarOpen((isOpen) => !isOpen);
      },
      toggleSidePanel: () => {
        sidePanel.setOpen(!sidePanel.isShown);
      },
      selectChat: (direction) => {
        const next = groupAlong(rowsHere(), groupUp, direction);
        if (next !== undefined) {
          groups.show(next);
        }
      },
    },
    { isReady },
  );
}
