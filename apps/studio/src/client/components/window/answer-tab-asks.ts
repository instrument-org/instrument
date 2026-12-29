import {
  type AgentTabAnswer,
  type AgentTabAsk,
  type AgentTabTold,
} from "@/shared/window/agent-tab-ask";
import { agentChatTabOf, notAPageToRead } from "@/shared/window/agent-opens";
import {
  agentOpenOf,
  comesUpOverWorkedIn,
  sideAcrossFromChat,
} from "@/shared/window/beside-chat";
import {
  closedGroupTabOf,
  closedSideOf,
  closedTabGroupOf,
  closedTabsOf,
} from "@/shared/window/closed-entry";
import { computerTabOf } from "@/shared/window/file-tabs";
import {
  describedTab,
  groupLayoutFor,
  groupReadOf,
} from "@/shared/window/group-awareness";
import { tabGroupListCommand } from "@/shared/window/tab-group-list-ops";
import { visitIdOf, visitInTab } from "@/shared/window/tab-history";
import {
  backToOpenerOf,
  draftOfTab,
  groupLayoutOf,
  type GroupLayout,
  isChatTab,
  isWorkedInTab,
  pagesDrawnIn,
  pagesOfTab,
  tabNamed,
} from "@/shared/window/tab-model";
import { chatHref } from "@/shared/window/window-href";
import { type WindowTab } from "@/shared/window/window-tab";
import { fileUrlOf } from "@/shared/file-url";
import { draftsAtom } from "@/client/drafts/store";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { captureException } from "@/client/lib/capture-exception";
import { wasPagePressed } from "@/client/lib/page-keyboard";
import {
  type ChatId,
  type LayoutRead,
  type PageMark,
  parseBrowserTargetId,
  type Refused,
  type TabAct,
  type WindowTabAnswer,
  type WindowTabTarget,
} from "@instrument-org/workspace/client";
import { useStore } from "jotai";
import { sleep } from "radashi";
import { useEffect, useRef } from "react";

import { markPutInViewByAgent } from "./agent-in-view";
import { noTabAt, tabHrefOfAppAddress } from "./app-address-tabs";
import { appTabsAtom } from "./app-tabs";
import { type BrowserTabsHandle } from "./browser-tabs";
import { draftName } from "./chats";
import { closedText } from "./closed-groups";
import { agentPageOfTab, pageFileOfTab } from "./hosted-page";
import { hrefOfFound, sayNothingAt } from "./named-path";
import { windowTabGroupsAtom } from "./open-groups";
import { tasksOfHref } from "./tab-location";
import { stepTabNow } from "./use-tab-steps";
import { readWindowLook, windowDraws } from "./window-look";
import {
  groupOnScreenAtom,
  newScreenId,
  type useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

/**
 * How long an agent's ask holds back the ones after it, which otherwise are
 * acted on in the order they came. One waiting on a window that never draws
 * would hold them for good. Shorter than an ask waits for its answer
 * (`WINDOW_TAB_TIMEOUT_MS`), so one right behind it is still answered.
 */
const ASK_HOLD_MS = 1000;

/** What the window does and names for an agent, beyond changing one tab. */
interface AgentsHands {
  /** The window's browser; null until it is mounted. */
  browser: BrowserTabsHandle | null;
  /** What a group is called, and the file it goes by, whose own title the workspace reads. */
  groupTitle: (
    layout: GroupLayout,
    held: string | undefined,
  ) => { file?: string; title: string };
  /** Makes a new tab group of tabs in this window, as Move to New Tab Group moves one, the window staying on its group; answers the group. */
  groupTabs: (ids: readonly string[]) => string;
  /** Moves tabs into a tab group, onto a side of it or beside a tab there (`useTabGroupActions().moveTabs`). */
  moveTabs: (
    ids: readonly string[],
    group: string,
    placing?: {
      isOnScreen?: boolean;
      place?: { anchor: string; where: "after" | "before" };
      side?: 0 | 1;
    },
  ) => void;
  /** Puts a tab group, or one made of tabs, in a window of its own; answers the group, or why none opened. */
  newWindow: (
    moving: { group: string } | { tabs: readonly string[] },
  ) => Promise<Refused | { group: string }>;
  /** Brings one entry of this window's closed list back; for an agent (`byAgent`), with what is in front left as it is. */
  reopenClosed: (
    entry: string,
    options?: { byAgent?: boolean; isOnScreen?: boolean },
  ) => void;
  /** A tab's title as a chat reads it. */
  titleOf: (tab: WindowTab) => string;
  windowTabs: Pick<
    ReturnType<typeof useWindowTabs>,
    | "handOverBeside"
    | "markOpenedBy"
    | "openAgentScreenBeside"
    | "openIn"
    | "raise"
    | "replace"
    | "stepTab"
    | "stepVisitOf"
  >;
}

/**
 * Answers what an agent asks of the window's tabs, as main sends it: one ask
 * after another, in the order they came. One main took back, or whose
 * deadline passed, is not begun, and nobody waits for its answer.
 *
 * Nothing here, nor in anything this file loads, asks the workspace: main
 * waits on the window while the workspace waits on main. What an answer
 * needs of the workspace comes with the ask (`AgentTabAsk`), or is left for
 * the workspace to add to the answer.
 */
export function useTabAskAnswers({
  isOpen,
  ...hands
}: AgentsHands & {
  /** Whether what the window opens on is made; nothing is answered before it is. */
  isOpen: boolean;
}) {
  const store = useStore();
  const latest = useSteadyCallbacks({
    answer: (ask: AgentTabAsk) => answerTabAsk(store, ask, hands),
  });
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    const { agentTabs } = window.api;
    if (!isOpen || agentTabs === undefined) {
      return;
    }
    const withdrawn = new Set<string>();
    const answerAsk = async (ask: AgentTabAsk) => {
      if (withdrawn.delete(ask.id) || Date.now() >= ask.deadline) {
        return;
      }
      agentTabs.answer(
        ask.id,
        await latest.answer(ask).catch((error: unknown) => {
          captureException(error);
          return { refused: "the window could not do that." };
        }),
      );
    };
    return agentTabs.onTold((told: AgentTabTold) => {
      if ("withdrawn" in told) {
        withdrawn.add(told.withdrawn);
        return;
      }
      queue.current = queue.current.then(() =>
        Promise.race([answerAsk(told), sleep(ASK_HOLD_MS)]),
      );
    });
  }, [isOpen, latest]);
}

/**
 * The window's answer to an ask, with the tab it made, for the ask's chat to
 * be marked as having opened it: one opened, or one that took another's
 * place.
 */
type Came = Refused | (WindowTabAnswer & { made?: string });

/** Does what an agent asked, marking a tab it made as its chat's. */
async function answerTabAsk(
  store: ReturnType<typeof useStore>,
  ask: AgentTabAsk,
  hands: AgentsHands,
): Promise<AgentTabAnswer> {
  const came = await doAsked(store, ask, hands);
  if ("refused" in came) {
    return came;
  }
  const { made, ...answer } = came;
  if (made !== undefined && ask.chatId !== undefined) {
    hands.windowTabs.markOpenedBy(made, ask.chatId);
  }
  return answer;
}

/**
 * Does what an agent asked of the tabs that main leaves to a window
 * (`agentTabs`), and says what came of it: the tab it made or acted on, or
 * why it did nothing. A tab is any tab of the window's, by its id. What it
 * opens lands beside the chat's tab main names (`chatTab`), as a click in the
 * chat does; a list is of that tab's group unless another is named.
 *
 * Reads the tabs as the window has them as it begins, main's own changes
 * among them, which the next render is yet to show.
 */
async function doAsked(
  store: ReturnType<typeof useStore>,
  { action, chatId: chat, file, windows, ...ask }: AgentTabAsk,
  {
    browser,
    groupTabs,
    groupTitle,
    moveTabs,
    newWindow,
    reopenClosed,
    titleOf,
    windowTabs,
  }: AgentsHands,
): Promise<Came> {
  const state = store.get(windowTabsAtom);
  const { tabs: allTabs } = state;
  const groupOwn = state.groups ?? {};
  const layoutOf = (group: string) => groupLayoutOf(state, group);
  const listedHere = store.get(windowTabGroupsAtom) ?? [];
  const reading = {
    titleOf,
    windowTabs: {
      allTabs,
      groupOnScreen: store.get(groupOnScreenAtom),
      layoutOf,
    },
  };
  /** The chat's tab its agent works from, as main names it, while this window has it in a group. */
  const chatTab = allTabs.find(
    (tab): tab is WindowTab & { group: string } =>
      tab.id === ask.chatTab && tab.group !== undefined,
  );
  /**
   * Whether a tab group is on screen: shown by an open window, this one or
   * another, that is not minimized or hidden, as main said with the ask.
   */
  const isGroupOnScreen = (group: string) =>
    windows.some(
      (window) => window.shown === group && window.outOfSight === undefined,
    );
  /** The tab an agent names by its id (`tabNamed`): a file's page is its file tab. */
  const namedTab = (id: string) => tabNamed(allTabs, id);
  /** The address of what a tab is asked to show, or why it can show nothing. */
  const hrefOf = (
    target: Exclude<WindowTabTarget, { kind: "page" }>,
  ): Refused | string => {
    if (target.kind === "app") {
      return (
        tabHrefOfAppAddress(target.address) ?? {
          refused: noTabAt(target.address),
        }
      );
    }
    if (file === undefined) {
      sayNothingAt(target.path);
      return {
        refused: `nothing this window can show is at ${target.path}.`,
      };
    }
    return hrefOfFound(file);
  };
  /**
   * The page an agent drives in a tab, by the page's id: a page tab's own,
   * or, for a tab standing on a page's file, the page its viewer draws,
   * opened now when the tab has none yet (one opened behind and never
   * drawn). Nothing for any other screen.
   */
  const agentPageOf = (tab: WindowTab): string | undefined => {
    const page = agentPageOfTab(allTabs, tab);
    return page === undefined || "id" in page
      ? page?.id
      : browser?.openOrFocus(page.open.url, { drawnIn: page.open.drawnIn });
  };
  /** An answer's page an agent drives, by the page's id, where there is one. */
  const targetOf = (tab: WindowTab): Pick<WindowTabAnswer, "targetId"> => {
    const page = agentPageOf(tab);
    return page === undefined ? {} : { targetId: page };
  };

  /**
   * Opens a screen an agent asked for in a tab group it named, not the one
   * its chat is in: after the tab up on the side with the keyboard, up there
   * unless a window shows the group (`isGroupOnScreen`), where it waits
   * behind, or comes up all the same when asked to (`front`). The window
   * stays on the group it shows. A page main opens
   * (`agentPageInNamedGroup`).
   */
  const openInNamedGroup = (
    group: string,
    target: Exclude<WindowTabTarget, { kind: "page" }>,
    { front }: { front: boolean },
  ): Came => {
    if (!allTabs.some((tab) => tab.group === group)) {
      return { refused: `no tab group ${group} is open.` };
    }
    const layout = layoutOf(group);
    const after = layout.sides[layout.focused]?.up;
    const behind = !front && isGroupOnScreen(group);
    const href = hrefOf(target);
    if (typeof href !== "string") {
      return href;
    }
    const tab = { group, href, id: newScreenId(), kind: "screen" as const };
    windowTabs.openIn(tab, {
      ...(after === undefined ? {} : { after }),
      group,
      select: !behind,
    });
    if (!behind) {
      markPutInViewByAgent(tab.id);
    }
    return { behind, made: tab.id, tabId: tab.id, ...targetOf(tab) };
  };

  /**
   * The first of these tabs that is the one the person is working in, in a
   * group on screen (`isWorkedInTab`, `isGroupOnScreen`), which an agent's
   * step, page shown in place or move out of its group leaves as it is
   * unless asked to (`anyway`).
   */
  const workedInOf = (tabs: readonly WindowTab[]) =>
    tabs.find(
      (tab) =>
        tab.group !== undefined &&
        isWorkedInTab(layoutOf(tab.group), tab, {
          chat,
          personPressed: (each) =>
            pagesOfTab(each, pagesDrawnIn(allTabs)).some(wasPagePressed),
        }) &&
        isGroupOnScreen(tab.group),
    );

  /**
   * The first of these tabs in a group this window does not list: one
   * another window shows, which only that window closes or moves tabs out of,
   * so an agent here never leaves it empty.
   */
  const tabOfOtherWindow = (tabs: readonly WindowTab[]) =>
    tabs.find(
      (tab): tab is WindowTab & { group: string } =>
        tab.group !== undefined && !listedHere.includes(tab.group),
    );

  /**
   * The chat's tab main names for a tab of its group, which a tab behind it
   * is moved across from (`moveAcrossFromChat`). None for a tab of another
   * group, or of a group another window shows.
   */
  const chatTabBeside = (tab: WindowTab) =>
    chatTab === undefined ||
    tab.group !== chatTab.group ||
    tabOfOtherWindow([tab]) !== undefined
      ? undefined
      : chatTab;

  /**
   * Moves a tab behind the chat's tab main names (`chatTabBeside`), on the
   * chat's own side, across from it (`sideAcrossFromChat`), where it comes up
   * without covering the chat; with `onlyAlone`, only in a group of one side.
   * Any other tab, or one in a group another window shows, stays where it is.
   */
  const moveAcrossFromChat = (
    tab: WindowTab,
    { onlyAlone }: { onlyAlone: boolean },
  ) => {
    const beside = chatTabBeside(tab);
    if (beside === undefined) {
      return;
    }
    const layout = layoutOf(beside.group);
    const side = sideAcrossFromChat(layout, beside.id, tab.id);
    if (side === undefined || (onlyAlone && layout.sides.length !== 1)) {
      return;
    }
    moveTabs([tab.id], beside.group, { side });
  };

  /**
   * Moves tabs where an agent asked: into a group, onto a side, or beside a
   * tab. A move onto a side that would leave nothing on the other is refused
   * rather than joining the two, so each split asked for is one. A group
   * some window shows keeps its keyboard where it is.
   */
  const moveAsked = (
    { group, place, side }: Extract<TabAct, { kind: "moveTabs" }>,
    moving: readonly WindowTab[],
  ): Came => {
    const ids = [...new Set(moving.map((tab) => tab.id))];
    const anchor = place && namedTab(place.anchor);
    if (place && anchor?.group === undefined) {
      return { refused: `no tab ${place.anchor} is open.` };
    }
    if (anchor !== undefined && ids.includes(anchor.id)) {
      return {
        refused: `${anchor.id} is one of the tabs to move; name another to put them beside.`,
      };
    }
    if (group !== undefined && anchor !== undefined && anchor.group !== group) {
      return {
        refused: `tab ${anchor.id} is not in the tab group ${group}.`,
      };
    }
    const into =
      group ??
      anchor?.group ??
      (moving.every((tab) => tab.group === moving[0]?.group)
        ? moving[0]?.group
        : undefined);
    if (into === undefined) {
      return {
        refused:
          "those tabs are in different tab groups; name the group to put them in.",
      };
    }
    if (!allTabs.some((tab) => tab.group === into)) {
      return { refused: `no tab group ${into} is open.` };
    }
    if (place && anchor) {
      moveTabs(ids, into, {
        place: { anchor: anchor.id, where: place.where },
      });
      return {};
    }
    if (side === undefined) {
      moveTabs(
        ids,
        into,
        group === undefined ? {} : { isOnScreen: isGroupOnScreen(group) },
      );
      return {};
    }
    const at = side === "left" ? 0 : 1;
    const layout = layoutOf(into);
    // In a group of one side, every tab that stays is the other side.
    const staying = layout.sides.flatMap(({ tabs }, index) =>
      layout.sides.length === 2 && index === at
        ? []
        : tabs.filter((tab) => !ids.includes(tab.id)),
    );
    if (staying.length === 0) {
      return {
        refused:
          "that leaves no tab on the other side, so there is nothing to put them beside.",
      };
    }
    moveTabs(ids, into, { side: at });
    return {};
  };

  /** The tab up on a side, as an agent reads it, and where a folder's view starts. */
  const tabUp = (tabId: string) => {
    const up = allTabs.find((each) => each.id === tabId);
    if (up === undefined) {
      return undefined;
    }
    const root =
      up.kind === "screen" ? computerTabOf(up.href)?.root : undefined;
    return {
      ...(root === undefined ? {} : { root }),
      tab: describedTab(reading, up),
    };
  };

  /**
   * What the window's History has closed, for main to list among the places
   * visited: the tabs, sides and groups this window closed, and those of the
   * chat's groups another open window's list has, by the closed list's ids,
   * which a reopen reaches in whichever window has them.
   */
  const closedRows = (): NonNullable<WindowTabAnswer["history"]> =>
    [
      ...store.get(appTabsAtom).recentlyClosed,
      ...(chat === undefined
        ? []
        : (ask.closedElsewhere ?? []).filter(closedByChatTest(chat, allTabs))),
    ].flatMap((entry) => {
      const whole = closedTabGroupOf(entry);
      const tabs = closedTabsOf(entry);
      if (entry.closedAt === undefined || tabs.length === 0) {
        return [];
      }
      const kind =
        whole === undefined ? "tab" : closedSideOf(entry) ? "side" : "group";
      return [
        {
          at: entry.closedAt,
          ...closedText({ kind, titles: tabs.map(titleOf) }),
          id: entry.id,
          kind: CLOSED_KINDS[kind],
        },
      ];
    });

  /** A tab's marks, by the id the agent reads it by; a page's, by the page the tab draws. */
  const markOf = (id: string): PageMark | undefined => {
    const tab = tabNamed(allTabs, id);
    const page = tab && agentPageOfTab(allTabs, tab);
    const target = parseBrowserTargetId(
      page !== undefined && "id" in page ? page.id : id,
    );
    if (target === null) {
      return undefined;
    }
    const using = ask.pageMarks?.using.find((each) => each.targetId === target);
    const failed = ask.pageMarks?.unreached.includes(target);
    return !using && !failed
      ? undefined
      : {
          ...(failed ? { failed: true as const } : {}),
          ...(using
            ? {
                using: {
                  camera: using.camera,
                  microphone: using.microphone,
                  paused: using.paused,
                },
              }
            : {}),
        };
  };

  /**
   * Every open window's tab groups as a chat reads them, the one in front
   * first, its pinned groups before the rest as its sidebar has them, each
   * marked shown where its window shows it, with what its sidebar row and
   * its new tabs say; the chat's own tab marked in whichever group has it.
   * The file a group goes by (`leadFiles`) and the task each task's tab
   * stands on (`taskTabs`) are named, for the workspace to say what the file
   * is titled and which tasks stopped.
   */
  const windowsRead = (): Required<
    Pick<WindowTabAnswer, "leadFiles" | "taskTabs" | "windows">
  > => {
    const leadFiles: Record<string, string> = {};
    const hasTabs = (group: string) =>
      allTabs.some((tab) => tab.group === group);
    const isPinned = (group: string) => groupOwn[group]?.pinned === true;
    const pinnedFirst = (groups: readonly string[]) => [
      ...groups.filter(isPinned),
      ...groups.filter((group) => !isPinned(group)),
    ];
    const drafts = store.get(draftsAtom);
    const unsentIn = (group: string): Record<string, string> =>
      Object.fromEntries(
        allTabs.flatMap((tab) => {
          const id = tab.group === group ? draftOfTab(tab) : undefined;
          const draft = drafts.find((each) => each.id === id);
          const name = draft && draftName(draft);
          return name === undefined ? [] : [[tab.id, name]];
        }),
      );
    const read = windows.map(({ groups, isThisWindow, outOfSight, shown }) => {
      // This window's own list is read here, as fresh as it is.
      const listing = isThisWindow ? listedHere : groups;
      const up = isThisWindow ? reading.windowTabs.groupOnScreen : shown;
      return {
        ...(isThisWindow ? { isThisWindow: true } : {}),
        groups: pinnedFirst(listing.filter(hasTabs)).map((group) => {
          const { isShown: _shownHere, ...layout } = groupLayoutFor(
            reading,
            group,
            chatTab?.id,
          );
          const own = groupOwn[group];
          const unsent = unsentIn(group);
          const marks = Object.fromEntries(
            layout.sides
              .flatMap((side) => side.tabs)
              .flatMap(({ id }) => {
                const mark = markOf(id);
                return mark === undefined ? [] : [[id, mark]];
              }),
          );
          const { file: lead, title } = groupTitle(layoutOf(group), own?.lead);
          if (lead !== undefined) {
            leadFiles[group] = lead;
          }
          return {
            ...layout,
            ...(Object.keys(marks).length === 0 ? {} : { marks }),
            ...(own?.name === undefined ? {} : { name: own.name }),
            title,
            ...(group === up ? {} : { isShown: false }),
            ...(group === up && outOfSight !== undefined ? { outOfSight } : {}),
            ...(Object.keys(unsent).length === 0 ? {} : { drafts: unsent }),
            ...(own?.pinned ? { pinned: true } : {}),
            ...(own?.project === undefined ? {} : { project: own.project }),
            ...(own?.shownAt === undefined ? {} : { shownAt: own.shownAt }),
          };
        }),
      };
    });
    const taskTabs = Object.fromEntries(
      allTabs.flatMap((tab) => {
        const named = tab.kind === "screen" ? tasksOfHref(tab.href) : undefined;
        return named?.chat === undefined
          ? []
          : [[tab.id, { chat: named.chat, task: named.task }]];
      }),
    );
    return { leadFiles, taskTabs, windows: read };
  };

  /**
   * A group this window reads, saying why it is out of sight where this
   * window shows it and is minimized or hidden, as its row in the windows
   * read says (`windowsRead`).
   */
  const withOutOfSight = (read: LayoutRead): LayoutRead => {
    const outOfSight = windows.find(
      ({ isThisWindow }) => isThisWindow,
    )?.outOfSight;
    return outOfSight === undefined || read.layout.isShown === false
      ? read
      : { ...read, layout: { ...read.layout, outOfSight } };
  };

  /** The windows' groups, and of one group, the chat's own unless it names another, its layout and its pages. */
  const listTabs = (named: string | undefined): WindowTabAnswer => {
    const group = named ?? chatTab?.group;
    // A tab on a page's file is listed with its page, by the tab's own
    // id and the page's id it is driven by, so the tab an agent
    // drives is the one the person sees.
    const pagesOf = (isWanted: (tab: WindowTab) => boolean) =>
      allTabs.flatMap((tab) => {
        const pageId = isWanted(tab) ? agentPageOf(tab) : undefined;
        if (pageId === undefined) {
          return [];
        }
        const page = allTabs.find((each) => visitIdOf(each) === pageId);
        const pageFile = pageFileOfTab(tab);
        return [
          {
            id: tab.id,
            targetId: pageId,
            title: (page?.kind === "page" && page.title) || "",
            url:
              (page?.kind === "page" && page.url) ||
              (pageFile === undefined ? "about:blank" : fileUrlOf(pageFile)),
          },
        ];
      });
    if (group === undefined) {
      return {
        ...windowsRead(),
        ...(chat === undefined
          ? {}
          : {
              opened: pagesOf(
                (tab) => tab.group !== undefined && tab.openedBy === chat,
              ),
            }),
      };
    }
    return {
      ...windowsRead(),
      pages: pagesOf((tab) => tab.group === group),
      read: withOutOfSight(
        groupReadOf(
          reading,
          group,
          chatTab?.group === group ? chatTab.id : undefined,
        ),
      ),
    };
  };

  if (action.kind === "open") {
    const { target } = action;
    if (target.kind === "page") {
      return NOT_THE_WINDOWS;
    }
    if (action.group !== undefined && action.group !== chatTab?.group) {
      return openInNamedGroup(action.group, target, {
        front: action.front === true,
      });
    }
    // Only beside the chat's tab, in its group: never a group of its own.
    const place = agentChatTabOf(chat, () => chatTab);
    if ("refused" in place) {
      return place;
    }
    const href = hrefOf(target);
    if (typeof href !== "string") {
      return href;
    }
    const opened = windowTabs.openAgentScreenBeside(href, {
      agent: agentOpenOf(action),
      chatTab: place.after,
      isOnScreen: isGroupOnScreen(place.group),
      openedBy: chat,
    });
    if (opened === undefined) {
      return { refused: "the window did not open a tab." };
    }
    if ("unopened" in opened) {
      return opened;
    }
    if (opened.front) {
      markPutInViewByAgent(opened.id);
    }
    // A page's file has its page opened at once, for an agent to drive
    // as it drives any page tab.
    return {
      behind: !opened.front,
      made: opened.id,
      tabId: opened.id,
      ...targetOf({ href, id: opened.id, kind: "screen" }),
    };
  }
  if (action.kind === "handOver") {
    // Only beside a chat's tab in this window; a chat open nowhere here
    // gets nothing.
    if (chat === undefined || chatTab === undefined) {
      return { refused: "the chat has no tab here." };
    }
    const href = hrefOf({ kind: "path", path: action.path });
    const opened =
      typeof href === "string"
        ? windowTabs.handOverBeside(href, {
            chatTab: chatTab.id,
            isOnScreen: isGroupOnScreen(chatTab.group),
            openedBy: chat,
          })
        : undefined;
    if (opened === undefined) {
      return { refused: "the window did not open a tab." };
    }
    if ("unopened" in opened) {
      return opened;
    }
    if (opened.front) {
      markPutInViewByAgent(opened.id);
    }
    return { behind: !opened.front, tabId: opened.id };
  }
  if (action.kind === "groupTabs" || action.kind === "moveTabs") {
    const moving = action.tabIds.flatMap((id) => namedTab(id) ?? []);
    const missing = action.tabIds.filter(
      (id) => namedTab(id)?.group === undefined,
    );
    if (missing.length > 0) {
      return { refused: `no tab ${missing.join(", ")} is open.` };
    }
    const elsewhere = tabOfOtherWindow(moving);
    if (elsewhere !== undefined) {
      return {
        refused: `tab ${elsewhere.id} is in the tab group ${elsewhere.group}, which is open in another window; it moves only from its own window.`,
      };
    }
    if (action.anyway !== true) {
      const into =
        action.kind === "moveTabs"
          ? (action.group ??
            (action.place && namedTab(action.place.anchor)?.group))
          : undefined;
      const working = workedInOf(
        action.kind === "groupTabs"
          ? moving
          : moving.filter((tab) => into !== undefined && tab.group !== into),
      );
      if (working !== undefined) {
        return { workedIn: working.id };
      }
    }
    return action.kind === "groupTabs"
      ? { group: groupTabs(moving.map(({ id }) => id)) }
      : moveAsked(action, moving);
  }
  if (action.kind === "newWindow") {
    if (action.group !== undefined) {
      return newWindow({ group: action.group });
    }
    const moving = action.tabIds.map(namedTab);
    const missing = action.tabIds.filter(
      (_id, at) => moving[at]?.group === undefined,
    );
    return missing.length > 0
      ? { refused: `no tab ${missing.join(", ")} is open.` }
      : newWindow({
          tabs: [...new Set(moving.flatMap((tab) => tab?.id ?? []))],
        });
  }
  if (action.kind === "placeGroup") {
    const { anchor, group, where } = action;
    const elsewhere = [group, anchor].find(
      (each) => !listedHere.includes(each),
    );
    if (elsewhere !== undefined) {
      return {
        refused: `the tab group ${elsewhere} is not in the sidebar of the window you work in, so it can’t be placed from here.`,
      };
    }
    if (group === anchor) {
      return { refused: "a tab group is placed beside another one." };
    }
    const own = groupOwn[group];
    const there = groupOwn[anchor];
    if ((own?.pinned === true) !== (there?.pinned === true)) {
      return {
        refused: `one of ${group} and ${anchor} is pinned and the other is not, and the sidebar lists pinned groups apart; pin or unpin one first.`,
      };
    }
    if (own?.project !== there?.project) {
      return {
        refused: `${group} and ${anchor} are in different projects, which the sidebar lists apart.`,
      };
    }
    store.set(
      windowTabGroupsAtom,
      tabGroupListCommand("listGroup", { group, place: { [where]: anchor } }),
    );
    return {};
  }
  if (action.kind === "look") {
    return (await windowDraws())
      ? { look: readWindowLook(tabUp) }
      : { refused: "the window is not on screen, so there is nothing to see." };
  }
  if (action.kind === "history") {
    return { history: closedRows() };
  }
  if (action.kind === "reopenClosed") {
    const entry = store
      .get(appTabsAtom)
      .recentlyClosed.find((each) => each.id === action.entry);
    if (!entry) {
      return {
        refused: `nothing in History is ${action.entry}; \`instrument window history --closed\` lists what can come back.`,
      };
    }
    const group = closedSideOf(entry)?.group ?? closedGroupTabOf(entry)?.group;
    const isOpenStill =
      group !== undefined && allTabs.some((tab) => tab.group === group);
    reopenClosed(
      entry.id,
      action.isPersonsTurn === true
        ? {}
        : {
            byAgent: true,
            ...(group === undefined
              ? {}
              : { isOnScreen: isGroupOnScreen(group) }),
          },
    );
    return isOpenStill ? { group } : {};
  }
  if (action.kind === "list") {
    return listTabs(action.group);
  }
  if (!("tabId" in action)) {
    return NOT_THE_WINDOWS;
  }
  const tab = namedTab(action.tabId);
  if (!tab) {
    return { refused: `no tab ${action.tabId} is open.` };
  }
  switch (action.kind) {
    case "close":
    case "follow": {
      return NOT_THE_WINDOWS;
    }
    case "replace": {
      if (isChatTab(tab)) {
        return {
          refused: `tab ${tab.id} is a chat, which stays as it is; open the page in a tab of its own.`,
        };
      }
      const working = action.anyway === true ? undefined : workedInOf([tab]);
      if (working !== undefined) {
        return { workedIn: working.id };
      }
      const { target } = action;
      if (target.kind === "page") {
        if (target.url === undefined) {
          return { refused: "replace needs an address or a path." };
        }
        if (tab.kind === "page") {
          browser?.navigateTab(tab.id, target.url);
          return { tabId: tab.id, targetId: visitIdOf(tab) };
        }
        const page = browser?.pageInPlaceOf(tab, target.url);
        return page === undefined
          ? {}
          : { made: tab.id, tabId: tab.id, targetId: page };
      }
      const href = hrefOf(target);
      if (typeof href !== "string") {
        return href;
      }
      const next = visitInTab(tab, {
        href,
        kind: "screen",
        visitId: newScreenId(),
      });
      windowTabs.replace(tab.id, next);
      markPutInViewByAgent(next.id);
      return { made: next.id, tabId: next.id, ...targetOf(next) };
    }
    case "read": {
      // Main reads the page's text, knowing the page.
      const page = agentPageOf(tab);
      return page === undefined
        ? { refused: notAPageToRead(describedTab(reading, tab)) }
        : { tabId: tab.id, targetId: page };
    }
    case "restore": {
      const page = agentPageOf(tab);
      return page !== undefined && browser?.restore(page)
        ? { tabId: tab.id, targetId: page }
        : { refused: `tab ${action.tabId} is not a page.` };
    }
    case "bringAcross": {
      moveAcrossFromChat(tab, { onlyAlone: true });
      return { tabId: tab.id };
    }
    case "show": {
      // Up on its side of its group, never switching the window to that
      // group: a background chat would take the screen from the person.
      // A tab behind the chat comes up across from it, never over it, nor
      // over the tab the person is working in, in a group on screen, unless
      // asked to.
      if (tab.group === undefined) {
        return { refused: `no tab ${tab.id} is open.` };
      }
      if (
        action.front !== true &&
        isGroupOnScreen(tab.group) &&
        comesUpOverWorkedIn(layoutOf(tab.group), tab.id, {
          chatTab: chatTabBeside(tab)?.id,
        })
      ) {
        return { tabId: tab.id, unshown: true };
      }
      moveAcrossFromChat(tab, { onlyAlone: false });
      windowTabs.raise(tab.id);
      markPutInViewByAgent(tab.id);
      return { tabId: tab.id };
    }
    case "step": {
      const working = action.anyway === true ? undefined : workedInOf([tab]);
      if (working !== undefined) {
        return { workedIn: working.id };
      }
      const stepped = stepTabNow(
        {
          allTabs,
          stepTab: windowTabs.stepTab,
          stepVisitOf: windowTabs.stepVisitOf,
        },
        tab,
        action.direction,
      );
      if (stepped !== undefined) {
        markPutInViewByAgent(stepped.tab.id);
        return {
          stepped: stepped.layer === "guest" ? "page" : "tab",
          tabId: stepped.tab.id,
        };
      }
      const opener =
        action.direction === "back" ? backToOpenerOf(state, tab.id) : undefined;
      return {
        refused: opener
          ? `tab ${tab.id} is at its start; a link in tab ${opener.id} opened it, and closing it (\`instrument window close ${tab.id}\`) returns there.`
          : `tab ${tab.id} has nothing to go ${action.direction} to.`,
      };
    }
  }
}

/** What a window says to an ask main answers itself (`agentTabs`), should one reach it. */
const NOT_THE_WINDOWS: Refused = {
  refused: "the window does not answer that.",
};

/** What an entry of the closed list is, as an agent's history names it. */
const CLOSED_KINDS = {
  group: "closedGroup",
  side: "closedSide",
  tab: "closedTab",
} as const;

/**
 * Whether a close on another window's list is a chat's: a tab of it is the
 * chat's own or one its agent opened, or stood in a group that has one of
 * those in this window.
 */
function closedByChatTest(chat: ChatId, allTabs: readonly WindowTab[]) {
  const href = chatHref(chat);
  const isChats = (tab: WindowTab) =>
    (tab.kind === "screen" && tab.href === href) ||
    (tab.kind === "page" && tab.openedBy === chat);
  const groups = new Set(
    allTabs.flatMap((tab) =>
      isChats(tab) && tab.group !== undefined ? [tab.group] : [],
    ),
  );
  return (entry: Parameters<typeof closedTabsOf>[0]) =>
    closedTabsOf(entry).some((tab) => isChats(tab) || groups.has(tab.group));
}
