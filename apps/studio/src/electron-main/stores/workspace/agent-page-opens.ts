import { type WindowTab } from "@/shared/window/window-tab";
import { agentChatTabOf } from "@/shared/window/agent-opens";
import { agentOpenOf } from "@/shared/window/beside-chat";
import { groupLayoutOf, type WindowTabs } from "@/shared/window/tab-model";
import { firstVisitOf } from "@/shared/window/tab-history";
import { type TabCommand } from "@/shared/window/tab-ops";
import { chatHref } from "@/shared/window/window-href";
import { chatOfAddress } from "@/shared/tab-identity";
import { workingTabOf } from "@/shared/working-tab";
import {
  type ChatId,
  ChatIdSchema,
  type Refused,
  StoreId,
  type TabAct,
} from "@instrument-org/workspace/electron";

/** A page's place beside its chat's tab: the change that puts it there, and its group. */
interface PagePlace {
  command: TabCommand;
  group: string;
}

/**
 * Where a page an agent asks for goes, read from the tabs main keeps: beside
 * its chat's working tab (`workingTabOf`), in that tab's group, never a
 * group of its own. Answers why nothing opens where it cannot, or undefined
 * for an open a window answers, as one of a screen or into a group the agent
 * named that is not its chat's. `isOnScreen` says whether a window has a
 * group up, where the person may be working (`agentPlacementOf`); every
 * group, where it is left out.
 */
export function agentPageOpen(
  tabs: readonly WindowTab[],
  isOpen: (group: string) => boolean,
  {
    action,
    chatId: chat,
  }: { action: Extract<TabAct, { kind: "open" }>; chatId?: ChatId },
  made: { id: StoreId.Tab; now: number },
  isOnScreen: (group: string) => boolean = () => true,
): undefined | Refused | PagePlace {
  const workingTab = (each: ChatId) => workingTabOf(tabs, each, isOpen);
  const { target } = action;
  if (
    target.kind !== "page" ||
    (action.group !== undefined &&
      action.group !==
        (chat === undefined ? undefined : workingTab(chat)?.group))
  ) {
    return undefined;
  }
  if (action.show && target.url === undefined) {
    return { refused: "a tab on screen needs an address." };
  }
  const place = agentChatTabOf(chat, workingTab);
  if ("refused" in place) {
    return place;
  }
  const { url } = target;
  return {
    command: {
      args: [
        {
          ask: {
            agent: agentOpenOf(action),
            chatTab: place.after,
            isOnScreen: isOnScreen(place.group),
          },
          id: made.id,
          openedAt: made.now,
          ...(chat === undefined ? {} : { openedBy: chat }),
          ...(url ? { url } : {}),
        },
      ],
      guest: { id: firstVisitOf(made.id), ...(url ? { url } : {}) },
      op: "openPageBesideChat",
    },
    group: place.group,
  };
}

/**
 * Where a page a chat's agent keeps with no tab (`tablessPages`) goes as it
 * gets one, read as `agentPageOpen` reads it: beside the chat's working tab,
 * its id and its guest kept.
 */
export function tablessPagePlace(
  tabs: readonly WindowTab[],
  isOpen: (group: string) => boolean,
  { chatId, tabId }: { chatId: ChatId; tabId: StoreId.Tab },
): Refused | PagePlace {
  const place = agentChatTabOf(chatId, (each) =>
    workingTabOf(tabs, each, isOpen),
  );
  return "refused" in place
    ? place
    : {
        command: {
          args: [{ ask: { agent: "work", chatTab: place.after }, id: tabId }],
          op: "adoptPageBesideChat",
        },
        group: place.group,
      };
}

/**
 * The groups a chat's agent works in, for `agentPageOpen`: those `isOpen`
 * counts, and for a chat with no tab in one of those, the groups only a
 * window closed to come back lists (`isInClosedWindow`), where its tab waits
 * for that window. A chat whose tab no group holds has none.
 */
export function groupsWorkedIn(
  tabs: readonly WindowTab[],
  chat: ChatId | undefined,
  {
    isInClosedWindow,
    isOpen,
  }: {
    isInClosedWindow: (group: string) => boolean;
    isOpen: (group: string) => boolean;
  },
): (group: string) => boolean {
  if (chat === undefined || workingTabOf(tabs, chat, isOpen) !== undefined) {
    return isOpen;
  }
  return (group) => isOpen(group) || isInClosedWindow(group);
}

/**
 * The tab each chat's agent works from (`workingTabOf` among the groups it
 * works in, `groupsWorkedIn`), by its id, for every chat with a tab in a
 * group. Each chat is read among its own tabs in groups, the only ones
 * `workingTabOf` counts for it, so each address is read once.
 */
export function workingTabsOf(
  tabs: readonly WindowTab[],
  lists: {
    isInClosedWindow: (group: string) => boolean;
    isOpen: (group: string) => boolean;
  },
): Record<string, string> {
  const tabsOfChat = new Map<ChatId, WindowTab[]>();
  for (const tab of tabs) {
    const chat = ChatIdSchema.safeParse(
      tab.kind === "screen" && tab.group !== undefined
        ? chatOfAddress(tab.href)
        : undefined,
    );
    if (!chat.success) {
      continue;
    }
    const own = tabsOfChat.get(chat.data);
    if (own === undefined) {
      tabsOfChat.set(chat.data, [tab]);
    } else {
      own.push(tab);
    }
  }
  const working: Record<string, string> = {};
  for (const [chat, own] of tabsOfChat) {
    const workingTab = workingTabOf(
      own,
      chat,
      groupsWorkedIn(own, chat, lists),
    );
    if (workingTab !== undefined) {
      working[chat] = workingTab.id;
    }
  }
  return working;
}

/**
 * The change that gives a chat a tab group of its own with no window open,
 * for the pages its agent opens: the chat's tab in a new group, as a chat
 * sent from a phone gets one, outside any project. None for a chat with a
 * tab in any group, which keeps the place it has.
 */
export function chatGroupGiven(
  tabs: readonly WindowTab[],
  chat: ChatId,
  made: { group: string; id: StoreId.Tab },
): TabCommand | undefined {
  if (
    tabs.some(
      (tab) =>
        tab.group !== undefined &&
        tab.kind === "screen" &&
        chatOfAddress(tab.href) === chat,
    )
  ) {
    return undefined;
  }
  return {
    args: [
      { group: made.group, href: chatHref(chat), id: made.id, kind: "screen" },
      { group: made.group, select: true },
    ],
    op: "openInGroup",
  };
}

/**
 * Where a page an agent opens into a tab group it named, not its chat's,
 * goes: after the tab up on the side with the keyboard there, up on its side
 * unless a window shows the group (`isOnScreen`), where it waits behind so
 * the person's view stays, or comes up all the same when asked to (`front`).
 * Answers the change and whether it waits, or why nothing opens.
 */
export function agentPageInNamedGroup(
  state: WindowTabs,
  {
    front = false,
    group,
    isOnScreen,
    url,
  }: {
    front?: boolean;
    group: string;
    isOnScreen: boolean;
    url: string | undefined;
  },
  made: { id: StoreId.Tab; now: number },
): { behind: boolean; command: TabCommand } | Refused {
  if (!state.tabs.some((tab) => tab.group === group)) {
    return { refused: `no tab group ${group} is open.` };
  }
  if (url === undefined) {
    return { refused: "a tab in another group needs an address." };
  }
  const layout = groupLayoutOf(state, group);
  const after = layout.sides[layout.focused]?.up;
  const behind = isOnScreen && !front;
  return {
    behind,
    command: {
      args: [
        {
          group,
          id: made.id,
          kind: "page",
          openedAt: made.now,
          openedUrl: url,
          url,
        },
        {
          ...(after === undefined ? {} : { after }),
          group,
          select: !behind,
        },
      ],
      guest: { id: firstVisitOf(made.id), url },
      op: "openInGroup",
    },
  };
}
