import { agentIdOf } from "@/client/components/window/tab-history";
import { joinTabGroups } from "@/client/components/window/tab-members";
import { type TabOpValue } from "@/client/components/window/tab-ops";
import { agentPageOpen } from "@/electron-main/stores/workspace/agent-page-opens";
import { keptTabsOf } from "@/electron-main/stores/workspace/kept-state";
import { askTabsInMain } from "@/electron-main/stores/workspace/serve-tab-asks";
import { makeTabGuest } from "@/electron-main/stores/workspace/tab-guests";
import { tabMembersIn } from "@/electron-main/stores/workspace/tab-service";
import {
  getAppWindows,
  hostWindowForGroup,
  isListedOpen,
} from "@/electron-main/windows/app-window";
import {
  StoreId,
  type WindowTabAnswer,
  type WindowTabRequest,
} from "@instrument-org/workspace/electron";
import { BrowserWindow, webContents } from "electron";

/**
 * The asks of an agent's that main answers from the tabs it keeps, whichever
 * window shows them: a page opened beside its chat's tab, a page it made
 * given its tab there (`adopt`, `agentPageOpen`), and a page tab's guest
 * brought back (`restore`). Main makes each page's guest, in the window it
 * picks (`hostWindowForGroup`). Undefined for every other ask, which a window
 * answers (`askWindow`), as it does a page opened into a group the agent
 * named and a file's page, which is that window's own. With no window
 * open there is none to mount a page in, so main answers none of them.
 */
export function answerAgentTabAsk(
  request: Omit<WindowTabRequest, "requestId">,
): Omit<WindowTabAnswer, "requestId"> | undefined {
  const { action, chatId: chat } = request;
  if (getAppWindows().length === 0) {
    return undefined;
  }
  if (action.kind === "restore") {
    const tab = namedTab(action.tabId);
    const host = hostWindowForGroup(tab?.group, chat);
    // A file's page is its window's.
    if (tab?.kind !== "page" || host === undefined) {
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
  const open = agentPageOpen(keptGroupsTabs(), isListedOpen, request, {
    id: StoreId.newTabId(),
    now: Date.now(),
  });
  if (open === undefined || "error" in open) {
    return open;
  }
  const { command, group, id } = open;
  let tabId: string = id;
  let behind: boolean | undefined;
  if (command !== undefined) {
    const host = hostWindowForGroup(group, chat);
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
      host,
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

/** The tabs of the groups every window shares, as main keeps them. */
function keptGroupsTabs() {
  return joinTabGroups(
    new Map(tabMembersIn("groups", keptTabsOf(undefined).groups)),
  ).tabs;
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
