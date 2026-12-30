import { addressKey } from "@/shared/bookmark-address";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { type ChatId } from "@instrument-org/workspace/client";

import { computerTabOf } from "@/shared/window/file-tabs";
import { type WindowTab } from "@/shared/window/window-tab";
import { useOpenGroupRows } from "./open-group-rows";
import { useWindowTabs } from "./window-tabs";

/** A tab of this window a page is open in, and the name of its tab group. */
export interface OpenPageTab {
  group: string | undefined;
  id: string;
}

/**
 * The tab of this window, other than the one in front, that a page is open
 * in, a file's by its `file:` address, with the name of the group it is in
 * as ⌘K lists it: a row for that page or file ends with Switch to tab, which
 * goes there. The one check ⌘K, the address field and a new tab's box make
 * for what is already open but a chat, which their rows go to instead.
 */
export function useOpenPageTab({
  chatTitles,
  enabled,
}: {
  chatTitles: Map<ChatId, string>;
  /** Whether the titles pages give themselves are read off the disk. */
  enabled: boolean;
}): (url: string) => OpenPageTab | undefined {
  const { active: frontTab, allTabs } = useWindowTabs();
  const groupRows = useOpenGroupRows({ chatTitles, enabled });
  // The first tab each page and each file is open in, with its place among
  // the tabs, by what the address names and by the file's path.
  const pageTabs = new Map<string, { at: number; tab: WindowTab }>();
  const fileTabs = new Map<string, { at: number; tab: WindowTab }>();
  for (const [at, tab] of allTabs.entries()) {
    if (tab.id === frontTab?.id) {
      continue;
    }
    const isPage = tab.kind === "page";
    const key = isPage
      ? tab.url && addressKey(tab.url)
      : computerTabOf(tab.href)?.file;
    const tabs = isPage ? pageTabs : fileTabs;
    if (key !== undefined && !tabs.has(key)) {
      tabs.set(key, { at, tab });
    }
  }
  return (url) => {
    const path = hostPathOfFileUrl(url);
    const page = pageTabs.get(addressKey(url));
    const file = path === undefined ? undefined : fileTabs.get(path);
    const tab = (
      page && file ? (page.at < file.at ? page : file) : (page ?? file)
    )?.tab;
    const group = groupRows.find((row) => row.entry.group === tab?.group);
    return tab && { group: group?.name, id: tab.id };
  };
}
