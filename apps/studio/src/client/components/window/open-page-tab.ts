import { sameAddress } from "@/shared/bookmark-address";
import { hostPathOfFileUrl } from "@/shared/file-url";
import { type ChatId } from "@instrument-org/workspace/client";

import { computerTabOf } from "@/shared/window/file-tabs";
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
  return (url) => {
    const path = hostPathOfFileUrl(url);
    const tab = allTabs.find(
      (each) =>
        each.id !== frontTab?.id &&
        (each.kind === "page"
          ? each.url !== undefined && sameAddress(each.url, url)
          : path !== undefined && computerTabOf(each.href)?.file === path),
    );
    const group = groupRows.find((row) => row.entry.group === tab?.group);
    return tab && { group: group?.name, id: tab.id };
  };
}
