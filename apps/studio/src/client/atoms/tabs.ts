import { keptAtom } from "@/client/lib/kept-state";
import { freshTabId } from "@/client/lib/tab-actions";
import {
  addTab,
  emptyTabsModel,
  type TabsModel,
} from "@/client/lib/tabs-model";
import { TabsModelSchema } from "@/shared/tabs";

function freshTabsModel(pathname: string): TabsModel {
  return addTab(emptyTabsModel(), { id: freshTabId(), pathname });
}

/**
 * A window's tabs, kept across launches under `key`, opening on one tab at
 * `pathname` the first time. A kept model that does not parse, or has no
 * tabs, opens on that one tab instead, so a stale or hand-edited value
 * cannot leave the window with nothing to show.
 */
export function tabsAtomOf(key: string, pathname: string) {
  return keptAtom<TabsModel>(
    "window",
    key,
    freshTabsModel(pathname),
    keptTabsOf,
  );
}

/**
 * Whether a kept tab stands on a website earlier builds opened at the
 * window's own level, an address no screen answers: such a tab is left out.
 */
function isWindowSite({ pathname }: { pathname: string }) {
  return pathname.startsWith("/sites/");
}

/**
 * The tabs a kept value gives a window, `initial` where it has none to show.
 * One with no tabs yet, as main writes for a window that has not written its
 * own, still brings the closes an agent made for it.
 */
export function keptTabsOf(value: unknown, initial: TabsModel): TabsModel {
  const parsed = TabsModelSchema.safeParse(value);
  if (!parsed.success) {
    return initial;
  }
  const stored = {
    ...parsed.data,
    recentlyClosed: parsed.data.recentlyClosed.filter(
      (tab) => !isWindowSite(tab),
    ),
    tabs: parsed.data.tabs.filter((tab) => !isWindowSite(tab)),
  };
  if (stored.tabs.length === 0) {
    return { ...initial, recentlyClosed: stored.recentlyClosed };
  }
  // Keep selection pointing at a tab that still exists.
  if (stored.tabs.some((tab) => tab.id === stored.selectedId)) {
    return stored;
  }
  return { ...stored, selectedId: stored.tabs[0]?.id ?? null };
}
