import { joinTabGroups } from "@/client/components/window/tab-members";
import { visitIdOf } from "@/client/components/window/tab-history";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  browserTargetOf,
  browserTargetOrNull,
  ChatIdSchema,
  StoreId,
  type TablessPage,
  type WorkspaceConfig,
} from "@instrument-org/workspace/electron";

import { keptTabsOf } from "./kept-state";
import { askTabsInMain } from "./serve-tab-asks";
import { tabMembersIn } from "./tab-service";

/**
 * The pages agents opened to work in with no tab in the window (`tabless`
 * to the workspace, `WorkspaceConfig.tablessPages`), kept as page tabs in no
 * group (`NO_GROUP_MEMBER`), each opened by its chat (`openedBy`): listed
 * for that chat's agents, given a group as the agent shows one or works in
 * it (`adoptPageBesideChat`), keeping its id, back to no group when the
 * window refuses the show it was given one for (`pageBackToNoGroup`), and
 * closed as its guest goes, which ends nothing else. None outlives a launch
 * (`noGroupMemberAtLaunch`).
 */

/** Keeps a page an agent made with no tab, opened by its chat, until its guest goes. */
function keep({
  chatId,
  tabId,
  url,
}: Parameters<NonNullable<WorkspaceConfig["tablessPages"]>["keep"]>[0]) {
  askTabsInMain({
    args: [{ id: tabId, openedAt: Date.now(), openedBy: chatId, url }],
    op: "keepPageWithNoGroup",
  });
  // A page that went already answers at once, and its tab goes with it.
  getBrowserViewManager().browser.onTargetDestroyed(
    browserTargetOf(tabId),
    () => {
      if (list().some((page) => page.tabId === tabId)) {
        askTabsInMain({ args: [tabId], op: "closeTab" });
      }
    },
  );
}

/** A page given its group for a show the window refused, back to no group. */
function backToNoGroup(tabId: StoreId.Tab) {
  askTabsInMain({ args: [tabId], op: "pageBackToNoGroup" });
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

export const tablessPages = { backToNoGroup, keep, list } satisfies NonNullable<
  WorkspaceConfig["tablessPages"]
>;
