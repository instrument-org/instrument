import { notePageKept } from "../../lib/chat/open-tabless-page";
import {
  loadInNewTab,
  onFirstAddress,
  whyNoPage,
} from "../../lib/new-tab-load";
import { type TabHost } from "../../lib/tab-host";
import { type WorkspaceServices } from "../../lib/workspace-services";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import {
  type AgentPages,
  type BrowserTargetId,
  browserTargetOf,
  type TablessPage,
} from "../../types";

/**
 * An app's pages with no tab (`TabHost.pages`, `tablessPages`), kept
 * in memory as the app keeps them as page tabs in no group: each until its
 * page goes, or until the app gives it a group (`forget`). `makePage` and
 * `closePage` are the browser's; the page made is loaded through the
 * services' browser as the app loads one, and a blank one is kept as it first
 * goes to an address.
 */
export function createTablessPagesHost(
  /** Read as a page opens or is kept, so the workspace may start after this is made. */
  services: () => Pick<WorkspaceServices, "browser" | "tabHost" | "workspace">,
  {
    closePage = () => Promise.resolve(),
    makePage = () => Promise.resolve(),
  }: {
    closePage?: (targetId: BrowserTargetId) => Promise<void>;
    makePage?: (targetId: BrowserTargetId) => Promise<void>;
  } = {},
) {
  const pages = new Map<string, TablessPage & { stop?: () => void }>();
  /** The blank pages gone nowhere yet, each with what stops the wait for its first address. */
  const blank = new Map<StoreId.Tab, () => void>();
  const forget = (tabId: string) => {
    const page = pages.get(tabId);
    page?.stop?.();
    pages.delete(tabId);
  };
  /** Keeps a page that is up as the chat's. */
  const keep = ({ chatId, tabId }: { chatId: ChatId; tabId: StoreId.Tab }) => {
    if (pages.has(tabId)) {
      return;
    }
    const page: TablessPage & { stop?: () => void } = {
      chatId,
      tabId,
      targetId: browserTargetOf(tabId),
    };
    pages.set(tabId, page);
    const kept = new AbortController();
    page.stop = () => {
      kept.abort();
    };
    void services()
      .browser.whenTargetDestroyed(page.targetId, kept.signal)
      .then(() => {
        forget(tabId);
      });
  };
  const tablessPages: NonNullable<TabHost["tablessPages"]> = {
    list: () =>
      [...pages.values()].map(({ chatId, tabId, targetId }) => ({
        chatId,
        tabId,
        targetId,
      })),
  };
  const agentPages: AgentPages = {
    close: async (tabId) => {
      const stop = blank.get(tabId);
      if (stop !== undefined) {
        stop();
        blank.delete(tabId);
        await closePage(browserTargetOf(tabId));
      }
    },
    open: async ({ address, by, tabId }, signal) => {
      const { browser } = services();
      const targetId = browserTargetOf(tabId);
      await makePage(targetId);
      if (signal?.aborted) {
        await closePage(targetId);
        signal.throwIfAborted();
      }
      if (address === undefined) {
        blank.set(
          tabId,
          onFirstAddress(browser, targetId, () => {
            blank.delete(tabId);
            keep({ chatId: by.chatId, tabId });
            const { tabHost, workspace } = services();
            notePageKept({ browser, by, tabHost, tabId, workspace });
          }),
        );
        return { address: "about:blank" };
      }
      const load = await loadInNewTab(browser, targetId, address);
      if (signal?.aborted) {
        await closePage(targetId);
        signal.throwIfAborted();
      }
      if (!("loaded" in load)) {
        await closePage(targetId);
        return "stayedBlank" in load && load.isDownload
          ? { download: true }
          : { refused: whyNoPage(address, load) };
      }
      keep({ chatId: by.chatId, tabId });
      return { address };
    },
  };
  return { forget, keep, pages: agentPages, tablessPages };
}
