import { type BrowserTab, type WindowTab } from "./window-tab";
import { type DrawnIn, type TabGuestOpen } from "@/shared/kept-state";
import { type ChatId } from "@instrument-org/workspace/client";

import {
  type BesideAsk,
  isShownByAgent,
  handOverBesideChat,
  openBesideChat,
} from "./beside-chat";
import {
  addPages,
  addScreen,
  arriveAt,
  closeSide,
  closeTab,
  dropGroup,
  fileTabWalked,
  focusSide,
  groupLayoutOf,
  joinSides,
  groupAroundPage,
  groupStanding,
  keepPageWithNoGroup,
  linkedOver,
  pageBackToNoGroup,
  type PageGivenGroup,
  markOpenedBy,
  markPrompted,
  markSignIn,
  moveTabTo,
  moveToGroup,
  navigateScreen,
  openingFrom,
  openInGroup,
  openOrFocusScreen,
  openPage,
  pageBecameDownload,
  popupClosed,
  pageBecomesFile,
  pageNavigated,
  pageTakesOver,
  patchPage,
  pickTab,
  type Placing,
  putUpBack,
  raiseTab,
  reopenSide,
  reopenTab,
  reorderGroup,
  replaceTab,
  restoreGroup,
  screenMoved,
  selectedTabIn,
  selectTab,
  sideIndexOf,
  startedOver,
  stepTrail,
  stepVisit,
  swapSides,
  tabShowing,
  tabToScreen,
  type WindowTabs,
  withChatSides,
  withGroupOwn,
} from "./tab-model";
import { type Opening } from "./tab-openers";

/**
 * Every change asked of the tabs, by name, with what it needs as plain
 * data: an id it makes and the time it reads are made by whoever asks, and
 * handed in. So a change means the same wherever it is applied, and applied
 * again over tabs that changed under it, and whoever keeps the tabs can
 * apply the changes of several windows one after another, in the order they
 * arrive.
 *
 * What is true only of the window asking goes in beside the change: the
 * group it has on screen. Each answers the tabs after it, and what the
 * asker wants to know of how it went.
 */

/** What a change is applied with that is the asking window's own. */
export interface TabOpContext {
  /** The group the window has on screen, or none. */
  onScreen: string | undefined;
}

interface Outcome<T> {
  state: WindowTabs;
  value: T;
}

/** A change of the tab model's that needs nothing of the window asking and answers nothing. */
const plain =
  <A extends unknown[]>(
    change: (state: WindowTabs, ...args: A) => WindowTabs,
  ) =>
  (
    state: WindowTabs,
    _context: TabOpContext,
    ...args: A
  ): Outcome<undefined> => ({
    state: change(state, ...args),
    value: undefined,
  });

const unchanged = <T>(state: WindowTabs, value: T): Outcome<T> => ({
  state,
  value,
});

/**
 * What an open beside a chat answers where none opened: what the agent
 * shows would wait behind, or split the window beside, the tab the person
 * is working in (`agentPlacementOf`).
 */
const UNOPENED = { unopened: true } as const;

export const TAB_OPS = {
  addPages: plain(addPages),
  arriveAt: plain(arriveAt),
  closeSide: plain(closeSide),
  closeTab: plain(closeTab),
  dropGroup: plain(dropGroup),
  fileTabWalked: plain(fileTabWalked),
  focusSide: plain(focusSide),
  joinSides: plain(joinSides),
  keepPageWithNoGroup: plain(keepPageWithNoGroup),
  linkedOver: plain(linkedOver),
  pageBackToNoGroup: plain(pageBackToNoGroup),
  swapSides: plain(swapSides),
  markOpenedBy: plain(markOpenedBy),
  markPrompted: plain(markPrompted),
  markSignIn: plain(markSignIn),
  moveTabTo: plain(moveTabTo),
  moveToGroup: plain(moveToGroup),
  openInGroup: plain(openInGroup),
  pageBecameDownload: plain(pageBecameDownload),
  pageBecomesFile: plain(pageBecomesFile),
  pageNavigated: plain(pageNavigated),
  pageTakesOver: plain(pageTakesOver),
  patchPage: plain(patchPage),
  pickTab: plain(pickTab),
  popupClosed: plain(popupClosed),
  putUpBack: plain(putUpBack),
  raiseTab: plain(raiseTab),
  reopenSide: plain(reopenSide),
  reopenTab: plain(reopenTab),
  reorderGroup: plain(reorderGroup),
  replaceTab: plain(replaceTab),
  restoreGroup: plain(restoreGroup),
  screenMoved: plain(screenMoved),
  selectTab: plain(selectTab),
  startedOver: plain(startedOver),
  tabToScreen: plain(tabToScreen),
  withGroupOwn: plain(withGroupOwn),

  /**
   * A page an agent kept with no group (`keepPageWithNoGroup`) given its
   * place beside its chat's tab, as an agent's page opened there lands
   * (`openBesideChat`), keeping its id and what it shows. Answers the tab,
   * whether it is up on its side, and its group before and after
   * (`given`), which `pageBackToNoGroup` puts back; nothing for a page that
   * is not one with no group or a chat's tab no group has, and `UNOPENED`
   * where none was placed.
   */
  adoptPageBesideChat: (
    state: WindowTabs,
    _context: TabOpContext,
    ask: { ask: Omit<BesideAsk, "previous">; id: string },
  ): Outcome<
    | undefined
    | typeof UNOPENED
    | { front: boolean; given: PageGivenGroup; id: string }
  > => {
    const page = state.tabs.find(
      (tab) =>
        tab.id === ask.id &&
        tab.kind === "page" &&
        tab.group === undefined &&
        tab.drawnIn === undefined,
    );
    const group = state.tabs.find((tab) => tab.id === ask.ask.chatTab)?.group;
    if (page === undefined || group === undefined) {
      return unchanged(state, undefined);
    }
    const placed = openBesideChat(
      { ...state, tabs: state.tabs.filter((tab) => tab !== page) },
      page,
      ask.ask,
    );
    if (placed.id === undefined) {
      return unchanged(state, UNOPENED);
    }
    // As every change leaves it (`applyTabCommand`).
    const left = withChatSides(state, placed.state);
    return {
      state: placed.state,
      value: {
        front: placed.front,
        given: {
          after: groupAroundPage(left, group, page.id),
          before: groupAroundPage(state, group, page.id),
          group,
          id: page.id,
          standing: groupStanding(left, group),
        },
        id: placed.id,
      },
    };
  },

  /** A file a chat's reply handed over, beside the chat's tab (`handOverBesideChat`); nothing for a chat's tab no group has, and `UNOPENED` where none opened. */
  handOverBeside: (
    state: WindowTabs,
    _context: TabOpContext,
    ask: {
      chatTab: string;
      href: string;
      id: string;
      isOnScreen?: boolean;
      openedBy: ChatId;
    },
  ): Outcome<
    undefined | typeof UNOPENED | { front: boolean; id: string; isNew: boolean }
  > => {
    if (!state.tabs.some((tab) => tab.id === ask.chatTab && tab.group)) {
      return unchanged(state, undefined);
    }
    const placed = handOverBesideChat(state, ask);
    if (placed.id === undefined) {
      return unchanged(state, UNOPENED);
    }
    return {
      state: placed.state,
      value: { front: placed.front, id: placed.id, isNew: placed.isNew },
    };
  },

  /** The tab the group on screen has up goes to a screen, in place (`navigateScreen`). */
  navigateScreenUp: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
    to: { href: string; id: string },
  ): Outcome<undefined> =>
    unchanged(
      onScreen === undefined
        ? state
        : navigateScreen(state, { group: onScreen, ...to }),
      undefined,
    ),

  /**
   * A screen beside what a group (the one on screen, unless one is named) has
   * up, right after the tab it was opened from, or at the end of a side
   * (`atEnd`): the side of the tab it was opened from, else the side with the
   * keyboard. Answers its tab, or nothing with no group to open in.
   */
  openScreenInNewTab: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
    ask: {
      atEnd: boolean;
      behind: boolean;
      from: string | undefined;
      group?: string;
      href: string;
      id: string;
    },
  ): Outcome<string | undefined> => {
    const group = ask.group ?? onScreen;
    if (group === undefined) {
      return unchanged(state, undefined);
    }
    const opening = ask.atEnd ? undefined : openingFrom(state, group, ask.from);
    const endOf =
      ask.atEnd && ask.from !== undefined
        ? sideIndexOf(groupLayoutOf(state, group), ask.from)
        : undefined;
    return {
      state: addScreen(state, {
        ...(opening?.tab === undefined ? {} : { after: opening.tab }),
        ...(opening === undefined ? {} : { from: opening }),
        group,
        href: ask.href,
        id: ask.id,
        select: !ask.behind,
        ...(endOf === undefined ? {} : { side: endOf }),
      }),
      value: ask.id,
    };
  },

  /**
   * Shows the screen tab already at an address in a group (the group on
   * screen, unless one is named), or opens one there. Answers its tab.
   */
  openOrFocusScreen: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
    ask: {
      after?: string;
      from?: Opening;
      group?: string;
      href: string;
      id: string;
      select: boolean;
    },
  ): Outcome<string | undefined> => {
    const key = ask.group ?? onScreen;
    if (key === undefined) {
      return unchanged(state, undefined);
    }
    const opened = openOrFocusScreen(state, {
      ...(ask.after === undefined ? {} : { after: ask.after }),
      group: key,
      href: ask.href,
      id: ask.id,
      ...(ask.from === undefined ? {} : { from: ask.from }),
      isWaiting: key !== onScreen,
      select: ask.select || key === onScreen,
    });
    return { state: opened.state, value: opened.id };
  },

  /**
   * A page beside a chat's tab, for the chat's agent or a link pressed in
   * the chat (`openBesideChat`). Answers the tab that shows it and whether
   * it is up on its side; nothing for a chat's tab no group has, and
   * `UNOPENED` where none opened.
   */
  openPageBesideChat: (
    state: WindowTabs,
    _context: TabOpContext,
    ask: {
      ask: Omit<BesideAsk, "previous">;
      id: string;
      openedAt: number;
      openedBy?: ChatId;
      url?: string;
    },
  ): Outcome<undefined | typeof UNOPENED | { front: boolean; id: string }> => {
    const group = state.tabs.find((tab) => tab.id === ask.ask.chatTab)?.group;
    if (group === undefined) {
      return unchanged(state, undefined);
    }
    const placed = openBesideChat(
      state,
      {
        group,
        id: ask.id,
        kind: "page",
        openedAt: ask.openedAt,
        ...(ask.openedBy === undefined ? {} : { openedBy: ask.openedBy }),
        ...(ask.openedBy !== undefined && isShownByAgent(ask.ask.agent)
          ? { shownToPerson: true }
          : {}),
        ...(ask.url ? { openedUrl: ask.url, url: ask.url } : {}),
      },
      ask.ask,
    );
    if (placed.id === undefined) {
      return unchanged(state, UNOPENED);
    }
    return {
      state: placed.state,
      value: { front: placed.front, id: placed.id },
    };
  },

  /**
   * A page tab as the pane opens one: in a tab's place, in a named group, or
   * beside the tab up. In the group on screen, or the group asked for: a
   * page opened while a chat is up is the chat's, and one a chat asked for
   * while another was up is still that chat's, waiting behind. Asked for in
   * a new tab, it lands right after the tab up, and waits behind it when
   * asked to.
   */
  openPageTab: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
    ask: {
      after?: string;
      behind: boolean;
      /** A page drawn inside a surface, which goes in no group. */
      drawnIn?: DrawnIn;
      from?: Opening;
      into?: string;
      newTab: boolean;
      page: BrowserTab;
      replacing?: WindowTab;
      show: boolean;
      side?: Placing["side"];
    },
  ): Outcome<undefined> => {
    if (ask.drawnIn !== undefined) {
      return unchanged(
        openPage(state, {
          drawnIn: ask.drawnIn,
          group: undefined,
          page: ask.page,
          select: false,
        }),
        undefined,
      );
    }
    const group = ask.into ?? onScreen;
    const opening =
      ask.from ??
      (ask.newTab ? openingFrom(state, group, undefined) : undefined);
    const beside = ask.after ?? (ask.newTab ? opening?.tab : undefined);
    return unchanged(
      openPage(state, {
        ...(beside === undefined ? {} : { after: beside }),
        ...(opening === undefined ? {} : { from: opening }),
        group,
        page: ask.page,
        ...(ask.replacing ? { replacing: ask.replacing } : {}),
        select:
          ask.newTab || ask.after !== undefined
            ? !ask.behind
            : !ask.behind &&
              (ask.show || ask.into === undefined || ask.into === onScreen),
        ...(ask.side === undefined ? {} : { side: ask.side }),
      }),
      undefined,
    );
  },

  /**
   * A screen at an address in a group (the group on screen, unless one is
   * named): up at once when that group is on screen, unless it is to wait
   * (`behind`), or when asked, and otherwise behind whatever it has up.
   * Answers its tab.
   */
  openScreen: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
    ask: {
      after?: string;
      behind?: boolean;
      from?: Opening;
      group?: string;
      href: string;
      id: string;
      select: boolean;
      side?: Placing["side"];
    },
  ): Outcome<string | undefined> => {
    const key = ask.group ?? onScreen;
    if (key === undefined) {
      return unchanged(state, undefined);
    }
    return {
      state: addScreen(state, {
        ...(ask.after === undefined ? {} : { after: ask.after }),
        group: key,
        href: ask.href,
        id: ask.id,
        ...(ask.from === undefined ? {} : { from: ask.from }),
        select: ask.select || (key === onScreen && ask.behind !== true),
        ...(ask.side === undefined ? {} : { side: ask.side }),
      }),
      value: ask.id,
    };
  },

  /**
   * A screen opened from a chat's tab (`openBesideChat`). Answers the tab
   * that shows it, whether it is up on its side, and the address that tab
   * stood at before; nothing for a chat's tab no group has, and `UNOPENED`
   * where none opened.
   */
  openScreenBesideChat: (
    state: WindowTabs,
    _context: TabOpContext,
    ask: {
      ask: Omit<BesideAsk, "previous">;
      href: string;
      id: string;
      openedBy?: ChatId;
    },
  ): Outcome<
    | undefined
    | typeof UNOPENED
    | { front: boolean; id: string; was: string | undefined }
  > => {
    const group = state.tabs.find((tab) => tab.id === ask.ask.chatTab)?.group;
    if (group === undefined) {
      return unchanged(state, undefined);
    }
    const placed = openBesideChat(
      state,
      {
        group,
        href: ask.href,
        id: ask.id,
        kind: "screen",
        ...(ask.openedBy === undefined ? {} : { openedBy: ask.openedBy }),
      },
      ask.ask,
    );
    if (placed.id === undefined) {
      return unchanged(state, UNOPENED);
    }
    const there = state.tabs.find((tab) => tab.id === placed.id);
    return {
      state: placed.state,
      value: {
        front: placed.front,
        id: placed.id,
        was: there?.kind === "screen" ? there.href : undefined,
      },
    };
  },

  /** The page the group on screen has up, marked as leaving for another address (`pageNavigated`). */
  pageNavigatedUp: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
  ): Outcome<undefined> => {
    const shown = selectedTabIn(state, onScreen);
    return unchanged(shown ? pageNavigated(state, shown.id) : state, undefined);
  },

  /**
   * Brings up the tab of the group on screen already showing what an address
   * shows (`tabShowing`). Answers whether one does.
   */
  selectShowing: (
    state: WindowTabs,
    { onScreen }: TabOpContext,
    href: string,
  ): Outcome<boolean> => {
    const tab =
      onScreen === undefined ? undefined : tabShowing(state, [onScreen], href);
    return tab
      ? { state: arriveAt(state, tab.id), value: true }
      : unchanged(state, false);
  },

  /** A tab with no router of its own stepped along its trail (`stepTrail`). Answers where it landed. */
  stepTrail: (
    state: WindowTabs,
    _context: TabOpContext,
    id: string,
    direction: -1 | 1,
  ): Outcome<string | undefined> => {
    const stepped = stepTrail(state, id, direction);
    return { state: stepped.state, value: stepped.href };
  },

  /** A tab stepped to the visit before or after what it shows (`stepVisit`). Answers the tab as it is then. */
  stepVisit: (
    state: WindowTabs,
    _context: TabOpContext,
    id: string,
    direction: -1 | 1,
  ): Outcome<undefined | WindowTab> => {
    const stepped = stepVisit(state, id, direction);
    return { state: stepped.state, value: stepped.next };
  },
};

/** The name of a change to the tabs. */
export type TabOp = keyof typeof TAB_OPS;

/** What a change is handed, after the tabs and the asking window's own. */
export type TabOpArgs<K extends TabOp> = (typeof TAB_OPS)[K] extends (
  state: WindowTabs,
  context: TabOpContext,
  ...args: infer A
) => unknown
  ? A
  : never;

/** What a change answers, beside the tabs after it. */
export type TabOpValue<K extends TabOp> = ReturnType<
  (typeof TAB_OPS)[K]
>["value"];

/**
 * One change to the tabs, as it is asked for and sent: its name and what it
 * is handed. The two are paired where a change is asked for (`TabsChange`),
 * which a value read off a wire can no longer be shown to be.
 */
export interface TabCommand {
  args: readonly unknown[];
  /** The page tab it opens, whose guest whoever keeps the tabs makes once the tab is kept. */
  guest?: TabGuestOpen;
  op: TabOp;
}

/** The tabs after a change, each split sized by what is in it (`withChatSides`), and what it answers. */
export function applyTabCommand(
  state: WindowTabs,
  context: TabOpContext,
  command: TabCommand,
): Outcome<unknown> {
  // Every change takes the tabs, the asker's own, then its arguments.
  const change = TAB_OPS[command.op] as (
    state: WindowTabs,
    context: TabOpContext,
    ...args: readonly unknown[]
  ) => Outcome<unknown>;
  const { state: after, value } = change(state, context, ...command.args);
  const isReopen = command.op === "reopenSide" || command.op === "reopenTab";
  return { state: withChatSides(state, after, { isReopen }), value };
}
