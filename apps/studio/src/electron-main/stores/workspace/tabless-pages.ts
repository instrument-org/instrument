import { joinTabGroups } from "@/client/components/window/tab-members";
import { type PageGivenGroup } from "@/client/components/window/tab-model";
import { visitIdOf } from "@/client/components/window/tab-history";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  browserTargetOf,
  browserTargetOrNull,
  ChatIdSchema,
  isPrivateChat,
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
  const isPrivate = isPrivateChat(chatId);
  askTabsInMain(
    {
      args: [{ id: tabId, openedAt: Date.now(), openedBy: chatId, url }],
      op: "keepPageWithNoGroup",
    },
    { isPrivate },
  );
  // A page that went already answers at once, and its tab goes with it.
  getBrowserViewManager().browser.onTargetDestroyed(
    browserTargetOf(tabId),
    () => {
      if (list().some((page) => page.tabId === tabId)) {
        askTabsInMain({ args: [tabId], op: "closeTab" }, { isPrivate });
      }
    },
  );
}

/**
 * The groups pages with no tab were given lately, each as it was before and
 * after (`PageGivenGroup`), by page: the latest few, since a show the window
 * refuses comes right after its page was given one.
 */
const givenGroups = new Map<
  string,
  { given: PageGivenGroup; isPrivate: boolean }
>();
const GIVEN_GROUPS_KEPT = 16;

/** Remembers the group a page with no tab was given (`adoptPageBesideChat`), for `backToNoGroup`. */
export function rememberGivenGroup(
  given: PageGivenGroup,
  { isPrivate }: { isPrivate: boolean },
) {
  givenGroups.delete(given.id);
  givenGroups.set(given.id, { given, isPrivate });
  for (const id of givenGroups.keys()) {
    if (givenGroups.size <= GIVEN_GROUPS_KEPT) {
      break;
    }
    givenGroups.delete(id);
  }
}

/**
 * A page given its group for a show the window refused, back to no group,
 * its group as it was before (`pageBackToNoGroup`).
 */
function backToNoGroup(tabId: StoreId.Tab) {
  const remembered = givenGroups.get(tabId);
  givenGroups.delete(tabId);
  if (remembered !== undefined) {
    askTabsInMain(
      { args: [remembered.given], op: "pageBackToNoGroup" },
      { isPrivate: remembered.isPrivate },
    );
  }
}

/**
 * The pages with no tab, oldest first within each kind of window, by the
 * chat whose agent opened each.
 */
function list(): TablessPage[] {
  return [false, true].flatMap((isPrivate) =>
    tablessIn(
      joinTabGroups(
        new Map(
          tabMembersIn("groups", keptTabsOf(undefined, { isPrivate }).groups),
        ),
      ).tabs,
    ),
  );
}

function tablessIn(tabs: ReturnType<typeof joinTabGroups>["tabs"]) {
  return tabs.flatMap((tab): TablessPage[] => {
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
