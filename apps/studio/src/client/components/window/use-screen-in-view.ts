import { screenOfHref } from "@/shared/instrument-screens";
import { type ChatId } from "@instrument-org/workspace/client";
import { type useAppTabs } from "./app-tabs";
import { type useTabNames } from "./tab-title";
import { screenActionOf, useRecordScreen } from "./screen-action";
import { type contextReaders } from "./send-context";
import { type useWindowTabs } from "./window-tabs";

export function useScreenInView({
  appTabs,
  chatTitles,
  names,
  screenHref,
  surfaces,
  windowTabs,
}: {
  appTabs: ReturnType<typeof useAppTabs>;
  chatTitles: Map<ChatId, string>;
  names: ReturnType<typeof useTabNames>;
  screenHref: string | undefined;
  surfaces: Parameters<typeof contextReaders>[0]["surfaces"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  // What the tab in view says it shows: a chat's or a site's tab up while
  // its pane is open, or the screen the window's tab is at.
  const tabInView = windowTabs.active;
  const groupInView = windowTabs.groupOnScreen;
  const surfaceInView =
    groupInView === undefined
      ? surfaces[appTabs.model.selectedId ?? ""]
      : tabInView?.kind === "screen"
        ? surfaces[tabInView.id]
        : undefined;
  const screenView = surfaceInView?.view ?? null;
  // The screen in front, for the action log once it settles: a built-in
  // page up in the group by its own address, as Settings at its part.
  const builtInInView =
    tabInView?.kind === "screen" && screenOfHref(tabInView.href)
      ? tabInView.href
      : undefined;
  const hrefInView = builtInInView ?? screenHref;
  useRecordScreen(
    screenActionOf({
      appName: (slug) => names.appsBySlug.get(slug)?.name,
      chatTitle: (chat) => chatTitles.get(chat),
      ...(surfaceInView?.walked
        ? { folderPath: surfaceInView.walked.hostPath }
        : {}),
      ...(hrefInView === undefined ? {} : { href: hrefInView }),
      view: screenView,
    }),
  );
  return screenView;
}
