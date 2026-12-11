import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type BrowserTargetId } from "../../types";
import { getWorkspaceConfig } from "../workspace-config";

/**
 * A page a chat's agent opened to work in that has no tab in the window:
 * its guest is up, mounted out of sight in the chat's window, and every
 * session of the chat drives it as a tab of the chat's (`chatTabs` lists
 * it), by the id agents name it by (`tabId`), which the tab it gets later
 * keeps.
 */
export interface TablessPage {
  chatId: ChatId;
  tabId: StoreId.Tab;
  targetId: BrowserTargetId;
}

/**
 * The chat's pages with no tab, by the id agents name each by, kept in
 * memory: a page with no tab has nothing the window keeps across a
 * relaunch, so it is gone after one.
 */
const pages = new Map<string, TablessPage & { stop: () => void }>();

/**
 * Keeps a page an agent opened with no tab as the chat's, until its guest
 * goes or it gets its tab (`forgetTablessPage`).
 */
export function keepTablessPage(page: TablessPage): void {
  if (pages.has(page.tabId)) {
    return;
  }
  const stop = getWorkspaceConfig().browser.onTargetDestroyed(
    page.targetId,
    () => {
      forgetTablessPage(page.tabId);
    },
  );
  pages.set(page.tabId, { ...page, stop });
  publisher.publish("browser.tablessPages", { chatId: page.chatId });
}

/** Lets go of a page with no tab: its guest went, or it has its tab now. */
export function forgetTablessPage(tabId: string): void {
  const page = pages.get(tabId);
  if (!page) {
    return;
  }
  page.stop();
  pages.delete(tabId);
  publisher.publish("browser.tablessPages", { chatId: page.chatId });
}

/** The chat's pages with no tab, oldest first. */
export function tablessPagesOf(chatId: ChatId): TablessPage[] {
  return [...pages.values()]
    .filter((page) => page.chatId === chatId)
    .map(({ chatId: chat, tabId, targetId }) => ({
      chatId: chat,
      tabId,
      targetId,
    }));
}

/** The page with no tab an id names, by the id agents name it by or its page's own. */
export function tablessPageNamed(id: string): TablessPage | undefined {
  const page =
    pages.get(id) ?? [...pages.values()].find((each) => each.targetId === id);
  return (
    page && { chatId: page.chatId, tabId: page.tabId, targetId: page.targetId }
  );
}
