import { useContext } from "react";

import { WindowContext } from "./context";
import { GroupTabContext } from "./group-tab";
import { matchScreen } from "@/shared/window/window-href";
import { useWindowTabs } from "./window-tabs";

/**
 * Brings up an app's own page: the tab its group has at it already, else a
 * new tab, so what is up stays as it is. The new tab lands after the tab
 * `from` names, else after the group's tab this is drawn in, on its side.
 */
export function useShowAppPage() {
  const appWindow = useContext(WindowContext);
  const windowTabs = useWindowTabs();
  const drawnIn = useContext(GroupTabContext)?.id;
  return (slug: string, from: { group?: string; tab?: string } = {}) => {
    const asking = from.tab ?? drawnIn;
    const group = from.group ?? windowTabs.groupOnScreen;
    const page = windowTabs.allTabs.find((tab) => {
      if (tab.kind !== "screen" || tab.group !== group) {
        return false;
      }
      const screen = matchScreen(tab.href);
      return screen.kind === "app" && screen.slug === slug;
    });
    if (page === undefined || !appWindow?.showTab?.(page.id)) {
      appWindow?.openScreen(`/apps/${slug}`, {
        gesture: "newTab",
        ...(asking === undefined ? {} : { from: { kind: "tab", tab: asking } }),
      });
    }
  };
}
