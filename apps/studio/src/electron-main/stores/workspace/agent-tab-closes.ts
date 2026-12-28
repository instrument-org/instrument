import { NEW_TAB_HREF, type WindowTab } from "@/shared/window/window-tab";
import {
  keptOf,
  withGroupClosed,
  withTabClosed,
} from "@/shared/window/closed-tabs";
import {
  agentCloseKeeps,
  groupLayoutOf,
  isBlankNewTab,
  isWorkedInTab,
  pagesOfTab,
  tabNamed,
  tabsIn,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { groupHref } from "@/shared/window/window-href";
import { type TabId, type TabsModel } from "@/shared/tabs";
import { type TabCommand } from "@/shared/window/tab-ops";
import { type AgentClosed } from "@/shared/kept-state";
import { type Refused, type VisitId } from "@instrument-org/workspace/schemas";
import { type TabAct, type TabAsk } from "@instrument-org/workspace/tabs";

/**
 * An agent's close of a tab or a whole tab group, read from the tabs main
 * keeps, as the sidebar's X and a tab's close do for the person: the changes
 * that make it, in order, what it took out (`AgentClosed`), and what the
 * agent is answered. A group's last tab closes the group, unless
 * the group is pinned, which gets a new tab first. What goes on the closed
 * list is what the person had: anything but an agent's own tab the person
 * never used (`agentCloseKeeps`), and a pinned group whole. A page drawn
 * inside a tab (a file's page) names that tab, as it does when shown, so its
 * close is the tab's; any other id main does not keep is no open tab.
 * Nothing closes where the tab, or a tab of the group, is the one the person
 * is working in, in a group a window has on screen (`isWorkedInTab`),
 * unless asked to (`anyway`): it answers that tab (`workedIn`).
 * Undefined for an ask this does not answer.
 */
export function agentTabClose(
  state: WindowTabs,
  { action, chatId: chat }: Pick<TabAsk<TabAct>, "action" | "chatId">,
  {
    hostedPageOwner,
    hostedPagesOf,
    isOnScreen,
    newTabId,
    personUsed,
  }: {
    /** The tab a page drawn inside a tab is drawn for, by the page's id. */
    hostedPageOwner: (tabId: string) => string | undefined;
    /** The guests of the pages drawn inside a tab, by the tab's id. */
    hostedPagesOf: (tabId: string) => readonly VisitId[];
    /** Whether some window shows a tab group. */
    isOnScreen: (group: string) => boolean;
    /** The id a pinned group's new tab takes. */
    newTabId: string;
    /** Whether the person has used a page, by its guest's id. */
    personUsed: (page: VisitId) => boolean;
  },
):
  | undefined
  | Refused
  | { workedIn: string }
  | {
      answer: { isListed?: boolean; tabId?: string };
      closed?: AgentClosed;
      commands: TabCommand[];
    } {
  if (action.kind !== "close" && action.kind !== "closeGroup") {
    return undefined;
  }
  // A file tab's page is the tab's: the person typing into it is using the tab.
  const pressed = (tab: WindowTab) =>
    pagesOfTab(tab, hostedPagesOf).some(personUsed);
  const workedIn = (tabs: readonly WindowTab[]) =>
    action.anyway === true
      ? undefined
      : tabs.find(
          (tab) =>
            tab.group !== undefined &&
            isOnScreen(tab.group) &&
            isWorkedInTab(groupLayoutOf(state, tab.group), tab, {
              chat,
              personPressed: pressed,
            }),
        );
  if (action.kind === "closeGroup") {
    const { group } = action;
    const tabs = tabsIn(state, group);
    if (tabs.length === 0) {
      return { refused: `no tab group ${group} is open.` };
    }
    const working = workedIn(tabs);
    if (working !== undefined) {
      return { workedIn: working.id };
    }
    const keeps =
      state.groups?.[group]?.pinned === true || agentCloseKeeps(tabs, pressed);
    return {
      answer: {
        isListed: keeps && tabs.some((tab) => !isBlankNewTab(tab)),
      },
      closed: { group, keeps },
      commands: [{ args: [group], op: "dropGroup" }],
    };
  }
  const named = (id: string) => tabNamed(state.tabs, id);
  const owner = hostedPageOwner(action.tabId);
  const tab =
    named(action.tabId) ?? (owner === undefined ? undefined : named(owner));
  if (tab === undefined) {
    return { refused: `no tab ${action.tabId} is open.` };
  }
  const working = workedIn([tab]);
  if (working !== undefined) {
    return { workedIn: working.id };
  }
  const answer = { tabId: tab.id };
  const { group } = tab;
  if (group === undefined) {
    return { answer, commands: [{ args: [tab.id], op: "closeTab" }] };
  }
  const isLast = tabsIn(state, group).every((each) => each.id === tab.id);
  const isPinned = state.groups?.[group]?.pinned === true;
  if (isLast && !isPinned) {
    return {
      answer,
      closed: { group, keeps: agentCloseKeeps([tab], pressed) },
      commands: [{ args: [group], op: "dropGroup" }],
    };
  }
  return {
    answer,
    closed: { group, keeps: agentCloseKeeps([tab], pressed), tab: tab.id },
    commands: [
      // An agent's close never ends a group the person pinned.
      ...(isLast
        ? [
            {
              args: [
                { group, href: NEW_TAB_HREF, id: newTabId, kind: "screen" },
                { group, select: false },
              ],
              op: "openInGroup",
            } satisfies TabCommand,
          ]
        : []),
      { args: [tab.id], op: "closeTab" },
    ],
  };
}

/**
 * What an agent's close puts on the closed list (`AgentClosed`), read from
 * the tabs as they were before it, as the person's close of the same would:
 * a tab with its place among its side's, a group's last side as the side, a
 * group whole with its pin and project. Nothing where the close keeps
 * nothing, or only blank new tabs closed.
 */
export function agentCloseOnList(
  state: WindowTabs,
  { group, keeps, tab: tabId }: AgentClosed,
  id: TabId,
): ((closed: TabsModel) => TabsModel) | undefined {
  if (!keeps) {
    return undefined;
  }
  const layout = groupLayoutOf(state, group);
  const place = { id, pathname: groupHref(group) };
  if (tabId !== undefined) {
    const [tab] = keptOf(state.tabs.filter((each) => each.id === tabId));
    return tab === undefined
      ? undefined
      : (closed) => withTabClosed(closed, layout, tab, place);
  }
  const kept = keptOf(tabsIn(state, group));
  if (kept.length === 0) {
    return undefined;
  }
  const own = state.groups?.[group];
  return (closed) =>
    withGroupClosed(closed, layout, kept, {
      ...place,
      ...(own?.pinned === true ? { pinned: true } : {}),
      project: own?.project,
      sidePanel: own?.sidePanel === true,
    });
}
