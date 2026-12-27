import { joinTabGroups } from "@/shared/window/tab-members";
import { visitIdOf } from "@/shared/window/tab-history";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  browserTargetOf,
  browserTargetOrNull,
  type ChatId,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/electron";
import {
  type TablessPage,
  type WorkspaceConfig,
} from "@instrument-org/workspace/workspace-host-protocol";

import { keptTabsOf } from "./kept-state";
import { askTabsInMain } from "./serve-tab-asks";
import { tabMembersIn } from "./tab-service";

/**
 * The pages agents opened to work in with no tab in the window (`agentPages`;
 * `tabless` to the workspace, `WorkspaceConfig.tablessPages`), kept as page tabs in no
 * group (`NO_GROUP_MEMBER`), each opened by its chat (`openedBy`): listed
 * for that chat's agents, given a group as the agent shows one or works in
 * it (`agentTabs`), keeping its id, back to no group where the act it was
 * given one for did not happen, and closed as its guest goes, which ends
 * nothing else. None outlives a launch (`noGroupMemberAtLaunch`).
 */

/** Keeps a page an agent has with no tab, opened by its chat, until its guest goes. */
export function keepTablessPage({
  chatId,
  tabId,
  url,
}: {
  chatId: ChatId;
  tabId: StoreId.Tab;
  url: string;
}): void {
  askTabsInMain({
    args: [{ id: tabId, openedAt: Date.now(), openedBy: chatId, url }],
    op: "keepPageWithNoGroup",
  });
  // A page that went already answers at once, and its tab goes with it.
  getBrowserViewManager().onTargetDestroyed(browserTargetOf(tabId), () => {
    if (list().some((page) => page.tabId === tabId)) {
      askTabsInMain({ args: [tabId], op: "closeTab" });
    }
  });
}

/** The pages with no tab, oldest first, by the chat whose agent opened each. */
function list(): TablessPage[] {
  const { tabs } = joinTabGroups(
    new Map(tabMembersIn("groups", keptTabsOf(undefined).groups)),
  );
  return tabs.flatMap((tab) => {
    const chatId = ChatIdSchema.safeParse(tab.openedBy);
    const tabId = StoreId.TabSchema.safeParse(tab.id);
    const targetId = browserTargetOrNull(visitIdOf(tab));
    return tab.kind === "page" &&
      tab.group === undefined &&
      tab.drawnIn === undefined &&
      chatId.success &&
      tabId.success &&
      targetId !== null
      ? [{ chatId: chatId.data, tabId: tabId.data, targetId }]
      : [];
  });
}

export const tablessPages = { list } satisfies NonNullable<
  WorkspaceConfig["tablessPages"]
>;
