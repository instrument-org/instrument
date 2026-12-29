import { isPageElement } from "@/client/lib/page-element";
import {
  ActiveTabProvider,
  TabIdProvider,
} from "@/client/hooks/use-active-tab";
import { ToolbarTooltipProvider } from "@/client/components/toolbar-tooltip-surface";
import { PortalContainerProvider } from "@/client/hooks/use-portal-container";
import { focusScreenHome, isKeyboardNowhere } from "@/client/lib/keyboard-home";
import { type TabRouter } from "@/client/lib/tab-router";
import { getRouterHistory } from "@/client/lib/tab-router-history";
import { restoreTabView } from "@/client/lib/tab-view-state";
import { keepEntryScrolls } from "@/client/lib/entry-scrolls";
import { type Tab } from "@/shared/tabs";
import { cn } from "@/client/lib/utils";
import { RouterProvider } from "@tanstack/react-router";
import { useSetAtom } from "jotai";
import { useEffect, useLayoutEffect, useRef } from "react";
import { appTabCommand } from "@/shared/window/app-tab-ops";
import { appTabsAtom } from "./app-tabs";

/**
 * One of the window's tabs: kept mounted and live behind the one on screen,
 * hidden rather than taken down, so a tab come back to is as it was. Its
 * router's every step is written back to the tab, with the whole history,
 * so the tab comes back after a launch where it stood.
 */
export function AppTabView({
  isActive,
  router,
  tab,
}: {
  isActive: boolean;
  router: TabRouter;
  tab: Tab;
}) {
  const setModel = useSetAtom(appTabsAtom);
  // The keyboard goes to the screen's home as the tab comes up, the one the
  // tab was last worked from, unless it is somewhere on screen by then (the
  // tab strip's own arrows, a field a command opened).
  const arrivesWithFocus = Boolean(tab.arrivingView?.focus);
  useEffect(() => {
    if (!isActive || arrivesWithFocus) {
      return;
    }
    const restore = () => {
      if (isKeyboardNowhere()) {
        focusScreenHome({ leaving: false });
      }
    };
    // A page is drawn outside every tab, and the one the tab going away
    // showed holds the keyboard until its slot lets it go and the pool hands
    // the keyboard back, which is after this commit: the keyboard is read
    // once that has settled.
    if (!isPageElement(document.activeElement)) {
      restore();
      return;
    }
    const frame = requestAnimationFrame(restore);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [arrivesWithFocus, isActive]);
  useEffect(() => {
    const unsubscribe = router.subscribe("onResolved", () => {
      setModel(
        appTabCommand("setTabPathname", {
          history: getRouterHistory(router),
          id: tab.id,
          pathname: router.state.location.href,
        }),
      );
    });
    return () => {
      unsubscribe();
    };
  }, [router, setModel, tab.id]);
  // Arriving from another window: its keyboard and scrolling go back as what
  // they stood on comes in, and only then is the tab drawn as it was.
  const arrivingView = tab.arrivingView;
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    return root ? keepEntryScrolls(router, root) : undefined;
  }, [router]);
  useEffect(() => {
    const root = rootRef.current;
    if (!arrivingView || !root) {
      return;
    }
    return restoreTabView(root, arrivingView, () => {
      setModel(appTabCommand("hasArrived", { id: tab.id }));
    });
  }, [arrivingView, setModel, tab.id]);
  return (
    <div
      ref={rootRef}
      data-app-tab-view={tab.id}
      className={cn(
        "absolute inset-0 flex",
        // Transparent as well as invisible, so a layer the compositor
        // promoted in a tab behind cannot stay painted over the one up, and
        // its contents skipped, so the window changing width lays out and
        // styles only the tab up. Skipped contents keep where they were
        // scrolled, and are laid out at the window's width as they show.
        isActive ? "visible" : "invisible opacity-0 skip-contents",
      )}
      {...(isActive ? { "data-app-tab-active": "" } : {})}
    >
      <PortalContainerProvider>
        {/* The width a screen gets, for `@container/app-content` variants;
          inside the portal provider, never above its target. */}
        <div className="peer @container/app-content flex min-h-0 min-w-0 flex-1">
          <TabIdProvider id={tab.id}>
            <ActiveTabProvider isActive={isActive}>
              <ToolbarTooltipProvider>
                <RouterProvider router={router} />
              </ToolbarTooltipProvider>
            </ActiveTabProvider>
          </TabIdProvider>
        </div>
        {/* While the tab draws nothing (its route's code still loading, for
          seconds on a dev launch), its top drags the window, where the
          screen's own tab strip will. It retires in the commit that draws
          the screen, so it never covers the screen's controls. */}
        {isActive && (
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 hidden h-10 [-webkit-app-region:drag] peer-empty:block"
          />
        )}
      </PortalContainerProvider>
    </div>
  );
}
