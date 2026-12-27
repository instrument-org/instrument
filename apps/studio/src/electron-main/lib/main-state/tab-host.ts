import { onKeptStateSet } from "@/electron-main/stores/workspace/kept-state";
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";
import { type TabHostState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";

/**
 * Main's state of the pages agents opened with no tab, as the host reads it:
 * read again once the kept tabs change, as many changes as come in one go
 * read once, and pushed when it reads otherwise than it was last sent.
 */
export const tabHostState = readOnChange<TabHostState>({
  onChange: (readSoon) =>
    onKeptStateSet((file) => {
      if (file === "groups") {
        readSoon();
      }
    }),
  read: () => ({ tabs: { tabless: [...tablessPages.list()] } }),
});
