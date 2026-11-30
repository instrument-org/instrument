import { NEW_TAB_HREF } from "@/client/atoms/window";
import { agentIdOf } from "@/client/components/window/tab-history";
import {
  agentCloseKeeps,
  isBlankNewTab,
  tabsIn,
  type WindowTabs,
} from "@/client/components/window/tab-model";
import { type TabCommand } from "@/client/components/window/tab-ops";
import { type AgentClosed, SITE_GROUP_PREFIX } from "@/shared/kept-state";
import { type WindowTabRequest } from "@instrument-org/workspace/electron";

/**
 * An agent's close of a tab or a whole tab group, read from the tabs main
 * keeps, as the sidebar's X and a tab's close do for the person: the changes
 * that make it, in order, what the windows are told of it (`AgentClosed`),
 * and what the agent is answered. A group's last tab closes the group, unless
 * the group is pinned, which gets a new tab first. What goes on the closed
 * list is what the person had: anything but an agent's own tab the person
 * never used (`agentCloseKeeps`), and a pinned group whole. Undefined for an
 * ask this does not answer, and for a tab main keeps in no shared group (a
 * window's own, a page drawn in a file's tab, a site at a window's own
 * level), which a window answers.
 */
export function agentTabClose(
  state: WindowTabs,
  { action }: Pick<WindowTabRequest, "action">,
  {
    isListedOpen,
    newTabId,
    personUsed,
  }: {
    /** Whether an open window lists a group, which puts what closed on its closed list. */
    isListedOpen: (group: string) => boolean;
    /** The id a pinned group's new tab takes. */
    newTabId: string;
    /** Whether the person has used a tab's page. */
    personUsed: (tabId: string) => boolean;
  },
):
  | undefined
  | { error: string }
  | {
      answer: { isListed?: boolean; tabId?: string };
      closed?: AgentClosed;
      commands: TabCommand[];
    } {
  if (action.kind === "closeGroup") {
    const { group } = action;
    const tabs = tabsIn(state, group);
    if (tabs.length === 0 || group.startsWith(SITE_GROUP_PREFIX)) {
      return { error: `no tab group ${group} is open.` };
    }
    const keeps =
      state.groups?.[group]?.pinned === true ||
      agentCloseKeeps(tabs, personUsed);
    return {
      answer: {
        isListed:
          keeps &&
          isListedOpen(group) &&
          tabs.some((tab) => !isBlankNewTab(tab)),
      },
      closed: { group, keeps },
      commands: [{ args: [group], op: "dropGroup" }],
    };
  }
  if (action.kind !== "close") {
    return undefined;
  }
  const tab =
    state.tabs.find((each) => agentIdOf(each) === action.tabId) ??
    state.tabs.find((each) => each.id === action.tabId);
  if (tab === undefined || tab.group?.startsWith(SITE_GROUP_PREFIX)) {
    return undefined;
  }
  const answer = { tabId: agentIdOf(tab) };
  const { group } = tab;
  if (group === undefined) {
    return { answer, commands: [{ args: [tab.id], op: "closeTab" }] };
  }
  const isLast = tabsIn(state, group).every((each) => each.id === tab.id);
  const isPinned = state.groups?.[group]?.pinned === true;
  if (isLast && !isPinned) {
    return {
      answer,
      closed: { group, keeps: agentCloseKeeps([tab], personUsed) },
      commands: [{ args: [group], op: "dropGroup" }],
    };
  }
  return {
    answer,
    closed: { group, keeps: agentCloseKeeps([tab], personUsed), tab: tab.id },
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
