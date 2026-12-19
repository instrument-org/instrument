import { SCREENS } from "@/shared/instrument-screens";
import { useEffectEvent, useLayoutEffect } from "react";
import { isBlankNewTab, isSplit } from "@/shared/window/tab-model";
import { setBuiltInPageGroupOpener } from "./built-in-pages";
import { type useOpeners } from "./use-openers";
import { type useTabGroupActions } from "./tab-groups";
import { matchScreen } from "@/shared/window/window-href";
import { type useWindowTabs } from "./window-tabs";
import { lightTab } from "./use-app-window-commands";

export function useBuiltInPageOpener({
  groups,
  openScreen,
  windowTabs,
}: {
  groups: ReturnType<typeof useTabGroupActions>;
  openScreen: ReturnType<typeof useOpeners>["openScreen"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  // Settings and Help, asked for from anywhere, are each a group of their
  // own, as New Tab Group makes one (every other built-in page is a tab of
  // the group up, `BuiltInPageOpener`): a group that is only a tab showing
  // it comes up, and otherwise a blank new tab up takes it in place, as a
  // browser's own pages do, whatever else its group has, unless the group is
  // a split. A
  // group the person added a tab or a side to is theirs, so the page opens
  // apart from it. It goes back to the group it was opened from, as Back or
  // closing it. Settings asked for with no part named opens at General and
  // leaves a tab of it where it stands. The Projects page is only ever the
  // group the sidebar's Projects row stands for (`showProjects`).
  const openBuiltInApart = useEffectEvent((href: string) => {
    if (matchScreen(href).kind === "projects") {
      groups.showProjects();
      return;
    }
    const opensAt = href === "/settings" ? SCREENS.settings.href : href;
    const tab = groups.bringUp(href, { alone: true });
    if (tab !== undefined) {
      lightTab(tab);
      return;
    }
    const up = windowTabs.active;
    if (
      up?.group !== undefined &&
      isBlankNewTab(up) &&
      !isSplit(windowTabs.layoutOf(up.group))
    ) {
      openScreen(opensAt, { gesture: "browserPage" });
      return;
    }
    groups.make({ href: opensAt, returns: "untilUnrelated" });
  });
  useLayoutEffect(
    () =>
      setBuiltInPageGroupOpener((href) => {
        openBuiltInApart(href);
      }),
    [],
  );
}
