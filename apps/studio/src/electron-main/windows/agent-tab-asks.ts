import { agentIdOf } from "@/client/components/window/tab-history";
import { joinTabGroups } from "@/client/components/window/tab-members";
import { type TabOpValue } from "@/client/components/window/tab-ops";
import { newGroupKey } from "@/client/components/window/window-href";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  agentPageOpen,
  chatGroupGiven,
  groupsWorkedIn,
} from "@/electron-main/stores/workspace/agent-page-opens";
import { agentTabClose } from "@/electron-main/stores/workspace/agent-tab-closes";
import {
  isGroupInClosedWindow,
  isGroupWaitingForWindow,
  keptTabsOf,
} from "@/electron-main/stores/workspace/kept-state";
import { askTabsInMain } from "@/electron-main/stores/workspace/serve-tab-asks";
import { makeTabGuest } from "@/electron-main/stores/workspace/tab-guests";
import { tabMembersIn } from "@/electron-main/stores/workspace/tab-service";
import {
  NO_WINDOW_OPEN,
  readWithNoWindow,
} from "@/electron-main/windows/agent-tab-reads";
import {
  getAppWindows,
  hostWindowForGroup,
  isListedOpen,
  listChatGroupInNextWindow,
} from "@/electron-main/windows/app-window";
import { pageHostId } from "@/electron-main/windows/page-host";
import {
  type ChatId,
  parseBrowserTargetId,
  StoreId,
  type WindowTabAnswer,
  type WindowTabRequest,
} from "@instrument-org/workspace/electron";
import { BrowserWindow, webContents } from "electron";

/**
 * The asks of an agent's that main answers from the tabs it keeps, whichever
 * window shows them: a tab or a tab group closed (`agentTabClose`), a page
 * opened beside its chat's tab, a page it made given its tab there (`adopt`,
 * `agentPageOpen`), and a page tab's guest brought back (`restore`). Main
 * makes each page's guest, in the window it picks (`hostWindowForGroup`).
 * Undefined for every other ask, which a window answers (`askWindow`), as it
 * does a page opened into a group the agent named and a file's page, which is
 * that window's own.
 *
 * With no window open, main answers every ask: what an agent reads from what
 * it keeps (`readWithNoWindow`), and what needs a window on screen with why
 * it did nothing. A chat with no tab in any group is given a group of its own
 * for its pages, which the next window lists (`chatGroupGiven`), and each
 * page is mounted in a window out of sight until a window shows it
 * (`page-host.ts`).
 *
 * A chat whose tabs are only in groups a window closed to come back lists,
 * open windows or none, works in that group: its pages open there, mounted
 * out of sight, and are there when that window comes back or another shows
 * the group.
 */
export async function answerAgentTabAsk(
  request: Omit<WindowTabRequest, "requestId">,
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  if (getAppWindows().length > 0) {
    return answerInMain(request, { isWindowOpen: true });
  }
  return (
    (await readWithNoWindow(
      keptGroups(),
      groupsWorkedInBy(request.chatId),
      request,
    )) ??
    answerInMain(request, { isWindowOpen: false }) ?? { error: NO_WINDOW_OPEN }
  );
}

/** The asks main answers whether or not a window is open (`answerAgentTabAsk`). */
function answerInMain(
  request: Omit<WindowTabRequest, "requestId">,
  { isWindowOpen }: { isWindowOpen: boolean },
): Omit<WindowTabAnswer, "requestId"> | undefined {
  const { action, chatId: chat } = request;
  if (action.kind === "close" || action.kind === "closeGroup") {
    return closeForAgent(request);
  }
  if (action.kind === "restore") {
    const tab = namedTab(action.tabId);
    const host = guestHostOf(tab?.group, chat);
    // A file's page is its window's. With no window open, a page comes back
    // out of sight.
    if (tab?.kind !== "page" || (host === undefined && isWindowOpen)) {
      return undefined;
    }
    makeTabGuest(
      {
        id: tab.id,
        ...(tab.url && tab.url !== "about:blank"
          ? { restoreUrl: tab.url }
          : {}),
      },
      host,
    );
    return { tabId: agentIdOf(tab), targetId: tab.id };
  }
  const made = { id: StoreId.newTabId(), now: Date.now() };
  const placeOpen = () =>
    agentPageOpen(keptGroupsTabs(), groupsWorkedInBy(chat), request, made);
  let open = placeOpen();
  if (!isWindowOpen && chat !== undefined && open && "error" in open) {
    const given = chatGroupGiven(keptGroupsTabs(), chat, {
      group: newGroupKey(),
      id: StoreId.newTabId(),
    });
    if (given !== undefined) {
      askTabsInMain(given);
      listChatGroupInNextWindow(chat);
      open = placeOpen();
    }
  }
  if (open === undefined || "error" in open) {
    return open;
  }
  const { command, group, id } = open;
  let tabId: string = id;
  let behind: boolean | undefined;
  if (command !== undefined) {
    // With no window open, none: the page is mounted out of sight.
    const host = guestHostOf(group, chat);
    const placed = askTabsInMain(
      {
        ...command,
        // A page the agent asked to show sounds as one the person opened
        // from a window with focus does.
        ...(command.guest !== undefined &&
        action.kind === "open" &&
        action.show &&
        isFocused(host)
          ? { guest: { ...command.guest, allowSound: true } }
          : {}),
      },
      { host },
    ) as TabOpValue<"openPageBesideChat">;
    if (placed === undefined) {
      return { error: "the window did not open a tab." };
    }
    tabId = placed.id;
    behind = !placed.front;
  }
  if (chat !== undefined) {
    askTabsInMain({ args: [tabId, chat], op: "markOpenedBy" });
  }
  const kept = keptGroupsTabs().find((tab) => tab.id === tabId);
  return {
    ...(behind === undefined || action.kind !== "open" ? {} : { behind }),
    tabId: kept === undefined ? tabId : agentIdOf(kept),
    targetId: tabId,
  };
}

/**
 * An agent's close, made by main (`agentTabClose`), each change told to the
 * windows, the last with what it took out, so the window listing its group
 * puts it on its closed list. A close no open window lists gets no Undo.
 */
function closeForAgent(request: Omit<WindowTabRequest, "requestId">) {
  const close = agentTabClose(keptGroups(), request, {
    isListedOpen,
    newTabId: StoreId.newTabId(),
    personUsed: (tabId) => {
      const target = parseBrowserTargetId(tabId);
      return (
        target !== null &&
        getBrowserViewManager().browser.personInputAt(target) !== undefined
      );
    },
  });
  if (close === undefined || "error" in close) {
    return close;
  }
  const { answer, closed, commands } = close;
  commands.forEach((command, at) => {
    askTabsInMain(
      command,
      at === commands.length - 1 && closed !== undefined ? { closed } : {},
    );
  });
  return answer;
}

/**
 * Whether a chat's agent works in a tab group: one an open window lists, or
 * one the app gave a chat with no window open, which the next window lists.
 */
function isWorkedIn(group: string) {
  return isListedOpen(group) || isGroupWaitingForWindow(group);
}

/** The groups a chat's agent works in, as main keeps them (`groupsWorkedIn`). */
function groupsWorkedInBy(chat: ChatId | undefined) {
  return groupsWorkedIn(keptGroupsTabs(), chat, {
    isInClosedWindow: isGroupInClosedWindow,
    isOpen: isWorkedIn,
  });
}

/**
 * The window to mount a page of a tab group in: the window out of sight for
 * a group only a window closed to come back lists, where the page waits for
 * a window to show the group, else the one `hostWindowForGroup` picks.
 */
function guestHostOf(group: string | undefined, chat: string | undefined) {
  return (
    (group !== undefined && isGroupInClosedWindow(group)
      ? pageHostId()
      : undefined) ?? hostWindowForGroup(group, chat)
  );
}

/** The groups every window shares, as main keeps them. */
function keptGroups() {
  return joinTabGroups(
    new Map(tabMembersIn("groups", keptTabsOf(undefined).groups)),
  );
}

/** The tabs of the groups every window shares, as main keeps them. */
function keptGroupsTabs() {
  return keptGroups().tabs;
}

/** A tab an agent names, by the id agents know it by or its own. */
function namedTab(id: string) {
  const tabs = keptGroupsTabs();
  return (
    tabs.find((tab) => agentIdOf(tab) === id) ??
    tabs.find((tab) => tab.id === id)
  );
}

/** Whether the window a guest goes to has the focus. */
function isFocused(host: number | undefined) {
  const contents = host === undefined ? undefined : webContents.fromId(host);
  return (
    contents !== undefined &&
    BrowserWindow.fromWebContents(contents)?.isFocused() === true
  );
}
