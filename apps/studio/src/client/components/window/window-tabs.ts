import { type WindowTab } from "@/shared/window/window-tab";
import { atom, type Atom, useAtomValue, useSetAtom, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
} from "react";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import {
  getTabRouter,
  onTabRouterMoved,
} from "@/client/lib/tab-router-registry";
import {
  askTabs,
  keptMembersAtom,
  nextTabAskId,
  onTabsAnswered,
} from "@/client/lib/kept-state";
import { walkedToPlace } from "@/shared/computer-href";
import {
  fileOfTabGroup,
  type TabGuestOpen,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import { screenOfHref } from "@/shared/instrument-screens";
import { workingTabOf } from "@/shared/working-tab";
import { type ChatId, StoreId } from "@instrument-org/workspace/client";

import { appTabsAtom, groupOfHref } from "./app-tabs";
import { type BesideAsk } from "@/shared/window/beside-chat";
import {
  backToOpenerOf,
  besideOf,
  chatUpIn,
  draftOfTab,
  groupLayoutOf,
  type GroupLayout,
  type GroupOwn,
  moveTabTo,
  type Placing,
  reopenSide,
  restoreGroup,
  screenMoved,
  tabsIn,
  selectedTabIn,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { draftsAtom } from "@/client/drafts/store";
import { type Draft } from "@/shared/drafts";
import {
  nextUpAfter,
  NO_OPENERS,
  type Opening,
  prunedOpeners,
  type TabOpeners,
} from "@/shared/window/tab-openers";
import {
  applyTabCommand,
  type TabCommand,
  type TabOp,
  type TabOpArgs,
  type TabOpValue,
} from "@/shared/window/tab-ops";
import { openPictureKeys } from "@/shared/tab-pictures";
import { joinTabGroups, splitTabGroups } from "@/shared/window/tab-members";
import { useIsGroupOpen, windowTabGroupsAtom } from "./open-groups";
import { openLinkAddress } from "./open-link-address";
import {
  asksPartOf,
  matchScreen,
  sameHref,
  showsSame,
} from "@/shared/window/window-href";

/**
 * Every group's tabs on this computer, one list across them, kept across
 * launches. Each group is one member of the kept file, under its own id, in
 * the shape the agent reads a group in: its sides, each its tabs in strip
 * order and the one up, which side has the keyboard, and its own pin,
 * project, share and when it last came up. A tab keeps neither its group nor its side, which the member says.
 * Written only here, through the functions of `tab-model.ts`.
 */
const keptTabsAtom = keptMembersAtom<WindowTabs>(
  fileOfTabGroup,
  WINDOW_TABS_KEY,
  {
    join: joinTabGroups,
    split: splitTabGroups,
  },
);

/** Which tab each was opened from, as this window saw it, until it loads again. */
const openersAtom = atom<TabOpeners>(NO_OPENERS);

/** A change this window asked of the main process, with what was true of the window as it asked. */
interface Asked {
  command: TabCommand;
  guest?: TabGuestOpen;
  id: string;
  onScreen: string | undefined;
  openers: TabOpeners;
}

/**
 * The changes this window asked for that the main process, which owns the
 * tabs, has not answered yet, oldest first. Each is shown at once, laid over
 * the tabs as main last told them, and let go as its answer comes: what main
 * made of it is in the tabs by then, whether or not that is what this
 * window expected.
 */
const askedAtom = atom<readonly Asked[]>([]);
askedAtom.onMount = (set) =>
  onTabsAnswered((id) => {
    set((asked) => asked.filter((each) => each.id !== id));
  });

/** How many changes this window has asked of the tabs and not had answered. */
export const tabChangesAskedAtom = atom((get) => get(askedAtom).length);

/** The tabs this window last showed, which the next ones share what is the same with. */
let lastShown: WindowTabs | undefined;

/**
 * The tabs as the main process last told them, with what this window asked
 * since laid over. Whatever is the same as it was shown before is the very
 * object it was: main's word arrives as fresh copies of every tab in a group,
 * and a screen that watches its tab would take each copy for a change.
 */
const shownTabsAtom = atom((get) => {
  const now = get(askedAtom).reduce<WindowTabs>((tabs, ask) => {
    const { openers: _own, ...kept } = applyTabCommand(
      { ...tabs, openers: ask.openers },
      { onScreen: ask.onScreen },
      ask.command,
    ).state;
    return kept;
  }, get(keptTabsAtom));
  lastShown = lastShown === undefined ? now : sharingWith(lastShown, now);
  return lastShown;
});

/** `now`, made of `was`'s own objects wherever the two say the same. */
function sharingWith(was: WindowTabs, now: WindowTabs): WindowTabs {
  const before = new Map(was.tabs.map((tab) => [tab.id, tab]));
  const tabs = now.tabs.map((tab) => {
    const same = before.get(tab.id);
    return same !== undefined && isEqual(same, tab) ? same : tab;
  });
  const shared = {
    activeByGroup: isEqual(was.activeByGroup, now.activeByGroup)
      ? was.activeByGroup
      : now.activeByGroup,
    ...(now.besideByGroup === undefined
      ? {}
      : {
          besideByGroup: isEqual(was.besideByGroup, now.besideByGroup)
            ? was.besideByGroup
            : now.besideByGroup,
        }),
    ...(now.groups === undefined
      ? {}
      : { groups: isEqual(was.groups, now.groups) ? was.groups : now.groups }),
    tabs:
      tabs.length === was.tabs.length &&
      tabs.every((tab, at) => tab === was.tabs[at])
        ? was.tabs
        : tabs,
  } satisfies WindowTabs;
  return shared.tabs === was.tabs &&
    shared.activeByGroup === was.activeByGroup &&
    shared.besideByGroup === was.besideByGroup &&
    shared.groups === was.groups
    ? was
    : shared;
}

/**
 * The tabs this window shows, with its own links between them, to read;
 * every change goes through `useWindowTabs`.
 */
export const windowTabsAtom = atom<WindowTabs>((get) => {
  const shown = get(shownTabsAtom);
  return { ...shown, openers: prunedOpeners(get(openersAtom), shown.tabs) };
});

/**
 * The window's tabs as a group drawn out of sight reads them, where one is
 * (`useTabsAtom`): the same object until something of that group's own
 * changes, so a change anywhere else in the window draws nothing of it. The
 * window's own tabs (`windowTabsAtom`) elsewhere.
 */
export const HeldTabsContext = createContext<Atom<WindowTabs> | null>(null);

/** The window's tabs as this part of the window reads them (`HeldTabsContext`). */
export function useTabsAtom(): Atom<WindowTabs> {
  return useContext(HeldTabsContext) ?? windowTabsAtom;
}

/** The window's tabs, changing only as something of `group`'s own does. */
export function heldTabsAtomOf(group: string): Atom<WindowTabs> {
  return selectAtom(
    windowTabsAtom,
    (state) => state,
    (a, b) =>
      sameLayout(groupLayoutOf(a, group), groupLayoutOf(b, group)) &&
      isEqual(a.groups?.[group], b.groups?.[group]),
  );
}

/** Counts the moves of the window's tab routers while something reads the group on screen. */
const tabRouterMovesAtom = atom(0);
tabRouterMovesAtom.onMount = (setMoves) =>
  onTabRouterMoved(() => {
    setMoves((moves) => moves + 1);
  });

/**
 * The group on screen: the group the window's tab up stands on, or none for
 * a screen that is its own route. Read from where the tab's router is, which
 * moves before the route resolves and the tab hears of it, and from the tab
 * itself before it has a router. Every reader of the group on screen, every
 * tab-group ask's `onScreen` included, reads this one value.
 */
export const groupOnScreenAtom = atom((get) => {
  get(tabRouterMovesAtom);
  const model = get(appTabsAtom);
  const tab = model.tabs.find((entry) => entry.id === model.selectedId);
  return tab
    ? groupOfHref(getTabRouter(tab.id)?.history.location.href ?? tab.pathname)
    : undefined;
});

/** The chat the group on screen has up (`chatUpIn`), if it has one. */
export const chatUpAtom = atom((get) => {
  const group = get(groupOnScreenAtom);
  return group === undefined ? undefined : chatUpIn(get(windowTabsAtom), group);
});

/** Whose pictures the window's tabs keep. */
export const openPictureKeysAtom = atom(
  (get) => new Set(openPictureKeys(get(shownTabsAtom))),
);

/** No glints, one map for every reader. */
const NO_GLINTS: ReadonlyMap<string, number> = new Map();

/**
 * Empty new chat tabs whose composer glints once, by how many times it was
 * asked to, so asking again plays it again: one a new tab or New asked for
 * while an empty new chat tab was up, where nothing else on screen would
 * change (`useTabGroups`). `NewChatView` takes its tab out as the glint ends
 * or the composer goes, so a tab shown again never glints.
 */
export const glintingNewChatTabsAtom = atom(NO_GLINTS);

/**
 * One change to the tabs, by its name (`tab-ops.ts`), applied to them as they
 * are at that moment with the group on screen as it is then. Answers what
 * the change answers.
 */
const applyAtom = atom(null, (get, set, command: TabCommand): unknown => {
  const current = get(windowTabsAtom);
  const onScreen = get(groupOnScreenAtom);
  const { state: next, value } = applyTabCommand(
    current,
    { onScreen },
    command,
  );
  if (next === current) {
    return value;
  }
  const { openers = NO_OPENERS, ...kept } = next;
  set(openersAtom, prunedOpeners(openers, next.tabs));
  if (
    kept.tabs !== current.tabs ||
    kept.activeByGroup !== current.activeByGroup ||
    kept.besideByGroup !== current.besideByGroup ||
    kept.groups !== current.groups
  ) {
    // The main process owns the tabs and applies the change itself. What it
    // changes here is shown at once, until main says what it made of it.
    const { guest, ...change } = command;
    const asked: Asked = {
      command: change,
      ...(guest === undefined ? {} : { guest }),
      id: nextTabAskId(),
      onScreen,
      openers: current.openers ?? NO_OPENERS,
    };
    if (askTabs(asked)) {
      set(askedAtom, (all) => [...all, asked]);
    } else {
      // With no one to ask, as in a test, the window keeps them itself.
      set(keptTabsAtom, kept);
    }
  }
  return value;
});

/** `applyAtom`, for what changes the tabs from outside a component: a driving script's new tab. */
export const tabsChangeAtom = applyAtom;

/**
 * The tabs set whole, as a test starts from them: nothing a window does, which changes them one named change at a time.
 *
 * @testonly
 */
export const seedWindowTabsAtom = atom(null, (_get, set, tabs: WindowTabs) => {
  const { openers = NO_OPENERS, ...kept } = tabs;
  set(openersAtom, openers);
  set(keptTabsAtom, kept);
});

/** Asks one change of the tabs by name, and hands back what it answers. */
export type TabsChange = <K extends TabOp>(
  op: K,
  ...args: TabOpArgs<K>
) => TabOpValue<K> | undefined;

/** Asks one change that opens a page tab, with the guest to make for it (`TabGuestOpen`), and hands back what it answers. */
export type TabsOpen = <K extends TabOp>(
  guest: TabGuestOpen,
  op: K,
  ...args: TabOpArgs<K>
) => TabOpValue<K> | undefined;

/**
 * Applies one change that opens a page tab, as `useWindowTabsChange` does,
 * the main process making the tab's guest once the tab is kept. Outside
 * Electron, where no one owns the tabs, nothing makes it.
 */
export function useWindowTabsOpen(): TabsOpen {
  const apply = useSetAtom(applyAtom);
  return useCallback<TabsOpen>(
    (guest, op, ...args) => apply({ args, guest, op }) as never,
    [apply],
  );
}

/**
 * Applies one change to the tabs as they are at that moment, with the group
 * on screen as it is then: for an effect or a listener that needs a setter
 * that never changes. Components otherwise use `useWindowTabs`.
 */
export function useWindowTabsChange(): TabsChange {
  const apply = useSetAtom(applyAtom);
  return useCallback<TabsChange>(
    (op, ...args) =>
      // What a change answers is known by its name, which the one atom
      // every change goes through cannot say.
      apply({ args, op }) as never,
    [apply],
  );
}

/**
 * Carries this window's links between its tabs (`TabOpeners`) through what
 * main changes for an agent, which knows none of them: a page that opened up
 * on a side is linked to the tab it came up over, and where the tab up on a
 * side closed, the one it came up over is up again.
 */
export function useAgentTabLinks() {
  const store = useStore();
  const change = useWindowTabsChange();
  useEffect(() => {
    let last = store.get(windowTabsAtom);
    return store.sub(windowTabsAtom, () => {
      const was = last;
      const now = store.get(windowTabsAtom);
      last = now;
      if (
        was.activeByGroup === now.activeByGroup &&
        was.besideByGroup === now.besideByGroup
      ) {
        return;
      }
      // A change of the window's own has said what is linked to what by here.
      const { openers: own } = store.get(openersAtom);
      for (const group of store.get(windowTabGroupsAtom) ?? []) {
        const before = groupLayoutOf(was, group).sides;
        for (const { tabs, up } of groupLayoutOf(now, group).sides) {
          const over = before.find((side) =>
            tabs.some((tab) => tab.id === side.up),
          )?.up;
          if (
            up !== undefined &&
            over !== undefined &&
            own[up] === undefined &&
            !was.tabs.some((tab) => tab.id === up)
          ) {
            change("linkedOver", up, over);
          }
        }
        const isThere = (tab: { id: string }) =>
          tabsIn(now, group).some((each) => each.id === tab.id);
        for (const { tabs, up } of before) {
          const link = up === undefined ? undefined : was.openers?.openers[up];
          if (
            up === undefined ||
            link === undefined ||
            own[up] !== link ||
            isThere({ id: up })
          ) {
            continue;
          }
          const left = tabs.filter((tab) => tab.id === up || isThere(tab));
          const next = nextUpAfter(
            left,
            up,
            prunedOpeners(was.openers ?? NO_OPENERS, left),
          );
          if (next !== undefined) {
            change("raiseTab", next.id);
          }
        }
      }
    });
  }, [change, store]);
}

/**
 * A group's sides as they are laid out now (`groupLayoutOf`), the same object
 * until one of its tabs, which tab is up on a side, or which side has the
 * keyboard changes: a switch to another group leaves it as it was, and with
 * it everything the group draws from it.
 */
export function useGroupLayout(group: string): GroupLayout {
  const tabs = useTabsAtom();
  const layout = useMemo(
    () => selectAtom(tabs, (state) => groupLayoutOf(state, group), sameLayout),
    [group, tabs],
  );
  return useAtomValue(layout);
}

/** The tab a group is held to go by (`GroupOwn.lead`), read for the group alone. */
export function useGroupLead(group: string): string | undefined {
  const tabs = useTabsAtom();
  const lead = useMemo(
    () => selectAtom(tabs, (state) => state.groups?.[group]?.lead),
    [group, tabs],
  );
  return useAtomValue(lead);
}

/** The name a group was given (`GroupOwn.name`), read for the group alone. */
export function useGroupName(group: string): string | undefined {
  const word = useMemo(
    () => selectAtom(windowTabsAtom, (state) => state.groups?.[group]?.name),
    [group],
  );
  return useAtomValue(word);
}

function sameLayout(a: GroupLayout, b: GroupLayout) {
  return (
    a.focused === b.focused &&
    a.sides.length === b.sides.length &&
    a.sides.every((side, index) => {
      const other = b.sides[index];
      return (
        other !== undefined &&
        side.up === other.up &&
        side.tabs.length === other.tabs.length &&
        side.tabs.every((tab, at) => tab === other.tabs[at])
      );
    })
  );
}

/**
 * The chat each group has up (`chatUpIn`), in the order of `groups`, one
 * group per line: the same array until one of them changes.
 */
export function useChatsUpIn(groups: string): readonly (ChatId | undefined)[] {
  const tabs = useTabsAtom();
  const chats = useMemo(
    () =>
      selectAtom(
        tabs,
        (state) =>
          groups === ""
            ? []
            : groups.split("\n").map((group) => chatUpIn(state, group)),
        (a, b) =>
          a.length === b.length && a.every((chat, at) => chat === b[at]),
      ),
    [groups, tabs],
  );
  return useAtomValue(chats);
}

/**
 * The drafts a tab names in its address (`draftOfTab`), the words typed in a
 * new tab: the same array until one of them changes. A reply typed in a
 * chat's box is a draft no tab names, so a key typed there leaves what reads
 * these be, where the whole list is new on every draft write.
 */
export function useTabDrafts(): readonly Draft[] {
  const tabs = useTabsAtom();
  const named = useMemo(
    () =>
      selectAtom(
        atom((get) => {
          const ids = new Set(get(tabs).tabs.map(draftOfTab));
          return get(draftsAtom).filter((draft) => ids.has(draft.id));
        }),
        (drafts) => drafts,
        (a, b) =>
          a.length === b.length && a.every((draft, at) => draft === b[at]),
      ),
    [tabs],
  );
  return useAtomValue(named);
}

/** No group's own record, one object for every render. */
const NO_GROUP_MEMBER_OWN: Record<string, GroupOwn> = {};

/** A fresh id for a screen tab. */
export function newScreenId() {
  return StoreId.newTabId();
}

/**
 * The window's tabs, in groups (`WindowTabs`). The group on screen is the
 * window's tab up's; the others keep what they have for when they come back,
 * and a host drawing a group somewhere else (a draft's band) draws the tab
 * that group has up.
 *
 * Every change is applied to the tabs as they are at that moment, with the
 * group on screen read then too, so two changes in one tick each see the
 * other's.
 */
export function useWindowTabs() {
  const state = useAtomValue(useTabsAtom());
  const groupOnScreen = useAtomValue(groupOnScreenAtom);
  const run = useWindowTabsChange();
  const isOpen = useIsGroupOpen();

  /**
   * Sends a tab to a screen, a step on in its history: a screen tab's router
   * walks, and the tab follows it as it lands, a chat's included; a page
   * becomes the screen.
   */
  const visitHref = (id: string, href: string) => {
    const router = getGroupTabRouter(id);
    if (!router) {
      run("tabToScreen", { href, id, newId: newScreenId() });
    } else if (!sameHref(router.history.location.href, href)) {
      router.history.push(href);
      // A router hears its history only while its screen is drawn, and
      // drawn again it stays where it last loaded, so one out of sight loads
      // here.
      if (!sameHref(router.latestLocation.href, href)) {
        void router.load();
      }
    }
  };

  return {
    /** The tab the group on screen has up. */
    active: selectedTabIn(state, groupOnScreen),
    /** Every tab of every group, for whoever holds something per tab rather than per strip. */
    allTabs: state.tabs,
    /** The tab up on the other side from a tab, in a group of two sides (`besideOf`). */
    besideOf: (id: string) => besideOf(state, id),
    /** The tab a chat's agent works from, where what it opens goes (`workingTabOf`). */
    chatTab: (chat: ChatId) => workingTabOf(state.tabs, chat, isOpen),
    /** The chat a group has up, the side with the keyboard first (`chatUpIn`). */
    chatUpIn: (group: string) => chatUpIn(state, group),
    activeByGroup: state.activeByGroup,
    /** Closes a tab; `up` comes up in its place where a step back named it (`closeTab`). */
    close: (id: string, options: { up?: string } = {}) => {
      run("closeTab", id, options);
    },
    /** One side of a group of two closed whole (`closeSide`). */
    closeSide: (group: string, side: 0 | 1) => {
      run("closeSide", group, side);
    },
    /** A closed side back as the side it was, its tab up, the keyboard where it was (`reopenSide`). */
    reopenSide: (placing: Parameters<typeof reopenSide>[1]) => {
      run("reopenSide", placing);
    },
    dropGroup: (group: string) => {
      run("dropGroup", group);
    },
    /** A page whose first navigation became a download: its tab goes back, or closes (`pageBecameDownload`). */
    pageBecameDownload: (id: string) => {
      run("pageBecameDownload", id);
    },
    /** A popup closed itself: its tab closes, and the opener's comes up when the popup's was up (`popupClosed`). */
    popupClosed: (id: string, opener: string) => {
      run("popupClosed", id, opener);
    },
    /** A group's pin, its project, the left side's share of two, its lead tab, or when it last came up, set (`withGroupOwn`). */
    setGroupOwn: (group: string, change: GroupOwn) => {
      run("withGroupOwn", group, change);
    },
    /** What each group keeps of its own, by its id. */
    groupOwn: state.groups ?? NO_GROUP_MEMBER_OWN,
    /** A tab marked as opened by a chat's agent (`markOpenedBy`). */
    markOpenedBy: (id: string, chat: ChatId) => {
      run("markOpenedBy", id, chat);
    },
    /** A tab marked as the one its chat was last sent a message from. */
    markPrompted: (id: string) => {
      run("markPrompted", id, Date.now());
    },
    /** A tab marked as the page an app's sign-in waits on, or unmarked (`markSignIn`). */
    markSignIn: (id: string, signIn: WindowTab["signIn"]) => {
      run("markSignIn", id, signIn);
    },
    /** A group's two sides made one (`joinSides`). */
    joinSides: (group: string) => {
      run("joinSides", group);
    },
    /** A group's two sides traded places, the keyboard staying with its tab (`swapSides`). */
    swapSides: (group: string) => {
      run("swapSides", group);
    },
    /** The side with the keyboard, in a group of two sides, moved to the other. */
    focusSide: (group: string, side: 0 | 1) => {
      run("focusSide", group, side);
    },
    /** The group on screen, by its key, or nothing while none is. */
    groupOnScreen,
    /** A group's sides as they are laid out now (`groupLayoutOf`). */
    layoutOf: (group: string) => groupLayoutOf(state, group),
    /**
     * A tab moved to a side of a group, at a place among that side's tabs:
     * within its strip, to the other side, or to another group
     * (`moveTabTo`).
     */
    moveTo: (move: Parameters<typeof moveTabTo>[1]) => {
      run("moveTabTo", move);
    },
    /**
     * A tab opened in a group as every open places one: on a side, right
     * after a tab, up with the keyboard when asked (`openInGroup`).
     */
    openIn: (
      tab: WindowTab,
      placing: Placing & { from?: Opening; select?: boolean },
    ) => {
      run("openInGroup", tab, placing);
    },
    /**
     * The tab the group on screen has up goes to a screen, in place. Here
     * and in the opens below, a link address opens where it lives instead
     * (`openLinkAddress`).
     */
    navigateScreen: (to: string) => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return;
      }
      // A screen tab walks there by its router, as `visitHref` sends it.
      const up = selectedTabIn(state, groupOnScreen);
      if (up?.kind === "screen" && getGroupTabRouter(up.id)) {
        visitHref(up.id, href);
        return;
      }
      run("navigateScreenUp", { href, id: newScreenId() });
    },
    /**
     * Shows the screen tab already at that address in a group (the group on
     * screen, unless one is named), or opens one there. It comes up in its
     * group when the group is on screen or when asked.
     */
    openOrFocusScreen: (
      to: string,
      {
        after,
        group,
        from,
        select = false,
      }: {
        /** The tab a new one opens right after, on that tab's side. */
        after?: string;
        group?: string;
        /** Why it opens (`Opening`). */
        from?: Opening;
        select?: boolean;
      } = {},
    ): string | undefined => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return undefined;
      }
      const id = newScreenId();
      const shown = run("openOrFocusScreen", {
        ...(after === undefined ? {} : { after }),
        ...(from === undefined ? {} : { from }),
        ...(group === undefined ? {} : { group }),
        href,
        id,
        select,
      });
      // A tab already showing the file goes to the place in its page asked
      // for, and one at a built-in page to the part of it asked for. Files
      // keeps the folder and layout it was left at.
      const was = state.tabs.find((tab) => tab.id === shown);
      if (
        shown !== undefined &&
        was?.kind === "screen" &&
        showsSame(was.href, href)
      ) {
        const walked = walkedToPlace(href, was.href);
        if (walked !== undefined) {
          visitHref(shown, walked);
        } else if (
          (screenOfHref(href) !== undefined ||
            matchScreen(href).kind === "debug") &&
          matchScreen(href).kind !== "computer" &&
          asksPartOf(href, was.href)
        ) {
          visitHref(shown, href);
        }
      }
      return shown;
    },
    /**
     * Brings up the tab of the group on screen already showing what an
     * address shows (`tabShowing`); false where none does.
     */
    selectShowing: (href: string): boolean =>
      run("selectShowing", href) ?? false,
    /**
     * Opens a screen at an address in a group (the group on screen, unless
     * one is named): up at once when that group is on screen, unless it is
     * to wait (`behind`), or when asked, and otherwise behind whatever it
     * has up.
     */
    openScreen: (
      to: string,
      {
        after,
        behind = false,
        group,
        id: given,
        from,
        select = false,
        side,
      }: {
        /** The tab it opens right after, on that tab's side. */
        after?: string;
        behind?: boolean;
        group?: string;
        /** The tab's id, for one the strip already draws by it: a file held over it. */
        id?: string;
        /** Why it opens (`Opening`). */
        from?: Opening;
        select?: boolean;
        side?: Placing["side"];
      } = {},
    ): string | undefined => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return undefined;
      }
      return run("openScreen", {
        ...(after === undefined ? {} : { after }),
        ...(behind ? { behind } : {}),
        ...(from === undefined ? {} : { from }),
        ...(group === undefined ? {} : { group }),
        href,
        id: given ?? newScreenId(),
        select,
        ...(side === undefined ? {} : { side }),
      });
    },
    /**
     * A screen opened from a chat's tab (`openBesideChat`). Answers the tab
     * that shows it, and whether it is up on its side; nothing for a chat's
     * tab no group has. A built-in page already there walks to the part
     * asked for.
     */
    openScreenBeside: (
      to: string,
      {
        openedBy,
        ...ask
      }: Omit<BesideAsk, "previous"> & {
        /** The chat whose agent opened it, whose last page it goes right after. */
        openedBy?: ChatId;
      },
    ): undefined | { front: boolean; id: string } => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return undefined;
      }
      const shown = run("openScreenBesideChat", {
        ask,
        href,
        id: newScreenId(),
        ...(openedBy === undefined ? {} : { openedBy }),
      });
      if (shown === undefined || "unopened" in shown) {
        return undefined;
      }
      const walked =
        shown.was === undefined ? undefined : walkedToPlace(href, shown.was);
      if (walked !== undefined) {
        visitHref(shown.id, walked);
      } else if (
        shown.was !== undefined &&
        screenOfHref(href) !== undefined &&
        asksPartOf(href, shown.was)
      ) {
        visitHref(shown.id, href);
      }
      return { front: shown.front, id: shown.id };
    },
    /**
     * A screen a chat's agent opens beside the chat's tab, always a tab of
     * its own (`agentPlacementOf`). Answers the tab and whether it is up on
     * its side, or `unopened` where what it shows would wait behind, or
     * split the window beside, the tab the person is working in; nothing
     * for a chat's tab no group has.
     */
    openAgentScreenBeside: (
      to: string,
      {
        openedBy,
        ...ask
      }: Pick<BesideAsk, "agent" | "chatTab" | "isOnScreen"> & {
        openedBy: ChatId | undefined;
      },
    ): undefined | { front: boolean; id: string } | { unopened: true } => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return undefined;
      }
      const opened = run("openScreenBesideChat", {
        ask,
        href,
        id: newScreenId(),
        ...(openedBy === undefined ? {} : { openedBy }),
      });
      return opened === undefined || "unopened" in opened
        ? opened
        : { front: opened.front, id: opened.id };
    },
    /**
     * A file a chat's reply handed over, beside the chat's tab
     * (`handOverBesideChat`): the group's tab showing it brought up, or a
     * tab of the agent's own, or `unopened` where either would cover a tab
     * the person opened in a group on screen. Nothing for a chat's tab no
     * group has.
     */
    handOverBeside: (
      to: string,
      {
        chatTab,
        isOnScreen,
        openedBy,
      }: { chatTab: string; isOnScreen: boolean; openedBy: ChatId },
    ):
      | undefined
      | { front: boolean; id: string; isNew: boolean }
      | { unopened: true } => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return undefined;
      }
      return run("handOverBeside", {
        chatTab,
        href,
        id: newScreenId(),
        isOnScreen,
        openedBy,
      });
    },
    /**
     * A screen of its own right after the tab a group (the one on screen,
     * unless one is named) has up, as a link opened in a new tab lands: up at
     * once, or waiting behind when asked.
     */
    openScreenInNewTab: (
      to: string,
      {
        atEnd = false,
        behind = false,
        from,
        group,
      }: {
        /** At the end of the side of the tab `from` names, else of the side with the keyboard: a bookmark's (`OpenFrom` `bookmark`). */
        atEnd?: boolean;
        behind?: boolean;
        /** The tab it was asked from, which it opens right after; left out, it was asked of the window, and opens after the tab up. */
        from?: string;
        group?: string;
      } = {},
    ): string | undefined => {
      const href = openLinkAddress(to);
      if (href === undefined) {
        return undefined;
      }
      return run("openScreenInNewTab", {
        atEnd,
        behind,
        from,
        ...(group === undefined ? {} : { group }),
        href,
        id: newScreenId(),
      });
    },
    /** The tab Back returns to from the start of a tab a link opened (`backToOpenerOf`). */
    backToOpenerOf: (id: string) => backToOpenerOf(state, id),
    replace: (id: string, next: WindowTab) => {
      run("replaceTab", id, next);
    },
    restoreGroup: (
      group: string,
      tabs: WindowTab[],
      ups?: Parameters<typeof restoreGroup>[3],
    ) => {
      run("restoreGroup", group, tabs, ups);
    },
    /** A closed tab back where it stood in its group, up in it with the keyboard unless it is not to be (`select`). */
    reopen: (
      tab: WindowTab,
      index: number,
      { select = true }: { select?: boolean } = {},
    ) => {
      run("reopenTab", { index, ...(select ? {} : { select }), tab });
    },
    /** The person sent a tab to an address of their own (`startedOver`). */
    startedOver: (id: string) => {
      run("startedOver", id);
    },
    /** A tab brought up by anything but the person's own pick of it in its strip, which a close goes back from (`arriveAt`). */
    arriveAt: (id: string, options: { keepsKeyboard?: boolean } = {}) => {
      run("arriveAt", id, options);
    },
    /** One tab up on its side, the keyboard staying where it is (`raiseTab`). */
    raise: (id: string) => {
      run("raiseTab", id);
    },
    /** One tab up in its group, with the keyboard, where nobody asked for it: a copy as its original stood, a drag drawing what it would do (`selectTab`). */
    bringUp: (id: string) => {
      run("selectTab", id);
    },
    /** The tab the person picked, up in its group, with the keyboard: on screen when the group is (`pickTab`). */
    select: (id: string) => {
      run("pickTab", id);
    },
    /**
     * A step along a screen tab's own trail: the address it steps to, which
     * the tab now stands on, or nothing when it has none left.
     */
    stepTab: (id: string, direction: -1 | 1): string | undefined => {
      const router = getGroupTabRouter(id);
      if (!router) {
        return run("stepTrail", id, direction);
      }
      // The router walks, and the tab follows it as it lands.
      const index = router.history.location.state.__TSR_index + direction;
      if (index < 0 || index >= router.history.length) {
        return undefined;
      }
      router.history.go(direction);
      return router.history.location.href;
    },
    /**
     * A step between what a tab has shown (a page, a screen) rather than
     * inside one, for the tab named, whether or not it is on screen.
     */
    stepVisitOf: (id: string, direction: -1 | 1): undefined | WindowTab =>
      run("stepVisit", id, direction),
    /** The tab a group has up, or would come on screen at. */
    selectedTabIn: (group: string | undefined) => selectedTabIn(state, group),
    /** The tabs of the group on screen, in strip order. */
    tabs: tabsIn(state, groupOnScreen),
    /** Sends a screen tab to another address, a step on in its history. */
    visitHref,
    /** A screen tab's router moved; the tab follows it. */
    screenMoved: (id: string, moved: Parameters<typeof screenMoved>[2]) => {
      run("screenMoved", id, moved);
    },
  };
}
