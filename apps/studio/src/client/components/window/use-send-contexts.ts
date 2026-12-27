import { type Draft } from "@/shared/drafts";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { type useAppTabs } from "./use-app-tabs";
import { tabTitle } from "./tab-title";
import { type BrowserTabsHandle } from "./browser-tabs";
import { layoutReadOf } from "@/shared/window/group-awareness";
import { contextReaders } from "./send-context";
import { type WindowShell as Shell } from "./shell-context";
import { type useWindowTabs } from "./window-tabs";

type Readers = Parameters<typeof contextReaders>[0];

export function useSendContexts({
  appTabs,
  browser,
  hrefNow,
  names,
  opened,
  screenView,
  surfaces,
  windowTabs,
}: {
  appTabs: ReturnType<typeof useAppTabs>;
  browser: BrowserTabsHandle | null;
  hrefNow: () => string;
  names: Readers["names"];
  opened: Readers["state"];
  screenView: Readers["screenView"];
  surfaces: Readers["surfaces"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  // What goes with a message, read at the moment of sending.
  const readersNow = () =>
    contextReaders({
      appTabId: appTabs.model.selectedId,
      browser,
      href: hrefNow(),
      names,
      screenView,
      state: opened,
      surfaces,
      windowTabs,
    });
  const draftContext = (
    draft: Draft,
    tabId: string | undefined,
    options?: { withPage?: boolean },
  ) => readersNow().draftContext(draft, tabId, options);
  // A chat's tab group as a message goes from it, read at the press. The
  // tab sent from is where the chat's agent works from then on (`chatTab`).
  const layoutNow = (tabId: string) => {
    windowTabs.markPrompted(tabId);
    return layoutReadOf(
      { titleOf: (tab) => tabTitle(tab, names), windowTabs },
      tabId,
    );
  };
  const contexts = useSteadyCallbacks({
    layoutContext: layoutNow,
    sendContext: (options: Parameters<Shell["sendContext"]>[0]) =>
      readersNow().sendContext(options),
  });
  return { contexts, draftContext };
}
