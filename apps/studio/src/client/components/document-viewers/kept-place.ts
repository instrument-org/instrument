import { useScreenVisit } from "@/client/components/window/screen-visit";
import { hostPathOfComputerFileUrl } from "@/client/lib/computer-file-url";
import { useState } from "react";

/** The file each of a tab's visits last showed in one kind of viewer, and where its viewer stood. */
export type KeptPlaces<T> = Map<string, { file: string; place: T }>;

/**
 * Where a file's viewer stood in this tab, for one drawn afresh as the tab
 * comes back up (`kept-screens.ts`) to go on from: the zoom or the sheet, which
 * `kept-scrolls.tsx` can't put back. `ofTabs` is a `keptByTab` store of the
 * viewer's own. Outside a tab of a group nothing is kept.
 */
export function useKeptPlace<T>(
  ofTabs: Map<string, KeptPlaces<T>>,
  url: string,
) {
  const visit = useScreenVisit();
  const file = hostPathOfComputerFileUrl(url) ?? url;
  const [kept] = useState(() => {
    const last = visit && ofTabs.get(visit.tabId)?.get(visit.visitId);
    return last?.file === file ? last.place : null;
  });
  return {
    keep: (place: T) => {
      if (!visit) {
        return;
      }
      const ofTab: KeptPlaces<T> = ofTabs.get(visit.tabId) ?? new Map();
      ofTab.set(visit.visitId, { file, place });
      ofTabs.set(visit.tabId, ofTab);
    },
    /** Null where there is none. */
    kept,
  };
}
