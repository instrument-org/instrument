import { type ChatId } from "@instrument-org/workspace/client";
import { type useAppTabs } from "./use-app-tabs";
import { type useTabNames } from "./tab-title";
import {
  groupScreenHrefOf,
  screenActionOf,
  useRecordScreen,
} from "./screen-action";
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
  // The screen in front, for the action log once it settles.
  const hrefInView = groupScreenHrefOf(tabInView) ?? screenHref;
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
    {
      besideId: tabInView && windowTabs.besideOf(tabInView.id)?.id,
      href: tabInView?.kind === "screen" ? tabInView.href : undefined,
      tabId: tabInView?.id,
    },
  );
  return screenView;
}
