import { type ChatId } from "../../schemas/chat-id";
import { type LayoutSnapshot } from "../../schemas/group-layout";
import { type WindowTabAnswer } from "../../schemas/window-tab";
import { type BrowserTargetId, parseBrowserTargetId } from "../../types";
import { resolveChat } from "../record-folders";
import { noteTabPages } from "../tab-activity";
import { getWorkspaceConfig } from "../workspace-config";
import { liveTabTitles } from "./tab-page";
import { askWindow, tablessPagesOf } from "./window-tab";

/**
 * A page tab of the chat's, as the window lists it: by the id agents name it
 * by (`id`) and the page an agent drives in it (`targetId`), which differ
 * for a tab on an HTML file.
 */
export type ChatPageTab = NonNullable<WindowTabAnswer["pages"]>[number] & {
  /** A page an agent opened with no tab in the window yet (`tablessPagesOf`). */
  tabless?: true;
  targetId: BrowserTargetId;
};

/**
 * The chat's page tabs, as the window has them now, in the strip's order,
 * then the pages its agents opened with no tab (`tabless`): every one is
 * every session's to see and drive. Undefined when no window answered.
 */
export async function chatPageTabs(
  chatId: ChatId,
): Promise<ChatPageTab[] | undefined> {
  return (await chatTabs(chatId))?.pages;
}

/** The chat's tabs as the window lists them (`chatTabs`). */
export interface ChatTabs {
  /** The chat's tab group as the chat reads it, where the window answered with it. */
  layout?: LayoutSnapshot;
  /** The tabs of the chat's group up on a side while the window shows the group; of each group its agents' tabs are in, for a chat in none. */
  onScreen: Set<string>;
  pages: ChatPageTab[];
  /**
   * Every tab of the chat's group, a tab on a file no page draws among them;
   * absent while the chat is in no group, where no tab can be told to have
   * left it.
   */
  standing?: Set<string>;
  /** The tab up on the side with the keyboard while the chat's group is on screen: the one the person is working in. */
  workedIn?: string;
}

/**
 * The chat's page tabs (`chatPageTabs`), and every tab in the chat's own tab
 * group, the one the pages are listed from. A chat in no group (one the
 * person drives from another computer, or whose tab they closed) has the
 * page tabs its agents opened, whichever group each is in, and its pages
 * with no tab. Undefined when no window answered.
 */
export async function chatTabs(chatId: ChatId): Promise<ChatTabs | undefined> {
  const answer = await askWindow({
    action: { kind: "list" },
    askedBy: chatId,
    group: resolveChat(chatId),
  });
  if (answer === undefined || answer.error !== undefined) {
    return undefined;
  }
  const isInGroup = answer.pages !== undefined;
  const listed: ChatPageTab[] = (answer.pages ?? answer.opened ?? []).flatMap(
    (tab) => {
      const targetId = parseBrowserTargetId(tab.targetId ?? tab.id);
      return targetId === null ? [] : [{ ...tab, targetId }];
    },
  );
  // The chat's pages with no tab come after its tabs, each until it has one.
  const { browser } = getWorkspaceConfig();
  const tabless = tablessPagesOf(chatId).filter(
    (page) => !listed.some((tab) => tab.id === page.tabId),
  );
  const titles =
    tabless.length === 0
      ? new Map<BrowserTargetId, string>()
      : await liveTabTitles(browser);
  const pages = [
    ...listed,
    ...tabless.map(
      (page): ChatPageTab => ({
        id: page.tabId,
        tabless: true,
        targetId: page.targetId,
        title: titles.get(page.targetId) ?? "",
        url: browser.getTargetAddress(page.targetId) ?? "about:blank",
      }),
    ),
  ];
  noteTabPages(pages);
  const standing = new Set<string>(pages.map((tab) => tab.id));
  // The chat's group is the one with the chat's own tab in it; for a chat in
  // none, every group with a tab its agents opened.
  const groups = (answer.windows ?? [])
    .flatMap((window) => window.groups)
    .filter((group) =>
      group.sides.some((side) =>
        side.tabs.some((tab) =>
          isInGroup ? tab.isThisChat : standing.has(tab.id),
        ),
      ),
    )
    .slice(0, isInGroup ? 1 : undefined);
  const onScreen = new Set<string>();
  let workedIn: string | undefined;
  for (const group of groups) {
    for (const tab of group.sides.flatMap((side) => side.tabs)) {
      if (isInGroup) {
        standing.add(tab.id);
      }
      if (tab.isUp === true && group.isShown !== false) {
        onScreen.add(tab.id);
      }
    }
    if (group.isShown !== false && group.outOfSight === undefined) {
      workedIn ??= group.sides[group.focused]?.tabs.find(
        (tab) => tab.isUp === true,
      )?.id;
    }
  }
  const layout = answer.read?.layout;
  return {
    ...(layout ? { layout } : {}),
    onScreen,
    pages,
    ...(isInGroup ? { standing } : {}),
    ...(workedIn === undefined ? {} : { workedIn }),
  };
}

/**
 * The tab an id names among the chat's page tabs: by the id agents name it
 * by, else by its page's id, which earlier builds named a tab on an HTML
 * file by.
 */
export function pageTabNamed(
  tabs: readonly ChatPageTab[] | undefined,
  id: string,
): ChatPageTab | undefined {
  return (
    tabs?.find((tab) => tab.id === id) ??
    tabs?.find((tab) => tab.targetId === id)
  );
}

/**
 * The id agents name the tab a page draws by: the tab's, for a page the
 * window lists, else the page's own.
 */
export function agentTabIdOf(
  tabs: readonly ChatPageTab[] | undefined,
  targetId: string,
): string {
  return tabs?.find((tab) => tab.targetId === targetId)?.id ?? targetId;
}

/**
 * The id agents name a tab an agent opened by, from its entry in the chat's
 * state: the tab's, or, for an entry an earlier build kept by its page's
 * id, the tab that page draws.
 */
export function openedTabId(
  tabs: readonly ChatPageTab[] | undefined,
  id: string,
): string {
  return pageTabNamed(tabs, id)?.id ?? id;
}
