import { getWorkspaceConfig } from "../../lib/workspace-config";
import {
  browserTargetOf,
  type TablessPage,
  type WorkspaceConfig,
} from "../../types";

/**
 * A host's pages with no tab (`WorkspaceConfig.tablessPages`), kept in
 * memory as the app keeps them as page tabs in no group: each until its
 * page goes, or until the host gives it a group (`forget`).
 */
export function createTablessPagesHost() {
  const pages = new Map<string, TablessPage & { stop?: () => void }>();
  const forget = (tabId: string) => {
    const page = pages.get(tabId);
    page?.stop?.();
    pages.delete(tabId);
  };
  const tablessPages: NonNullable<WorkspaceConfig["tablessPages"]> = {
    keep: ({ chatId, tabId }) => {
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
      void getWorkspaceConfig()
        .browser.whenTargetDestroyed(page.targetId, kept.signal)
        .then(() => {
          forget(tabId);
        });
    },
    list: () =>
      [...pages.values()].map(({ chatId, tabId, targetId }) => ({
        chatId,
        tabId,
        targetId,
      })),
  };
  return { forget, tablessPages };
}
