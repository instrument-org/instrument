import { HAS_DEVELOPER_STRIP } from "@/client/atoms/developer-strip";
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import {
  type DotTone,
  IconWithDot,
} from "@/client/components/icons/icon-with-dot";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { useWindowDragPress } from "@/client/hooks/use-window-drag-press";
import {
  type SidebarAlert,
  useSidebarAlert,
} from "@/client/hooks/use-sidebar-alert";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { AppMenuBar } from "./app-menu-bar";
import { chatListOptions } from "./chat-list-query";
import { needInGroups } from "./group-leads";
import { useOpenGroups } from "./tab-groups";
import { groupOnScreenAtom, useWindowTabs } from "./window-tabs";
import { useAtom, useAtomValue } from "jotai";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * How long after the sidebar starts to slide out the traffic lights come
 * back: past the moment its toggle, which rides its edge, is clear of them.
 */
const LIGHTS_AFTER_SLIDE_MS = 120;

/** How each thing the sidebar's button can say looks and reads. */
const ALERTS: Record<SidebarAlert, { dot: DotTone; words: string }> = {
  asking: { dot: "asking", words: "A chat needs you" },
  "cant-reach": { dot: "asking", words: "Can’t reach Instrument" },
  "cant-update": { dot: "asking", words: "Can’t update" },
  offline: { dot: "asking", words: "Offline" },
  problem: { dot: "stopped", words: "Problem to report" },
  stopped: { dot: "stopped", words: "A chat stopped" },
  unread: { dot: "unread", words: "New reply" },
};

/** What the chats in the window's tab groups have for the person (`needInGroups`). */
function useNeedInSidebar() {
  const { open } = useOpenGroups();
  const { layoutOf } = useWindowTabs();
  const groupUp = useAtomValue(groupOnScreenAtom);
  const { data: chats = [] } = useQuery(chatListOptions());
  return needInGroups({
    chats,
    groupUp,
    groups: open.map(({ group }) => ({ group, layout: layoutOf(group) })),
  });
}

/**
 * The errors counted beside the version in the sidebar's foot
 * (`DeveloperVersion`): none outside developer mode, or in a build whose band
 * along the window's foot counts them whether the sidebar is out or away.
 */
function useSidebarErrorCount(): number {
  const isDeveloperMode = useDeveloperMode();
  const isCounted = isDeveloperMode && !HAS_DEVELOPER_STRIP;
  const { data } = useQuery(
    rpcClient.utils.live.exceptions.experimental_liveOptions({
      enabled: isCounted,
    }),
  );
  return isCounted ? (data?.total ?? 0) : 0;
}

/**
 * Puts the sidebar of tab groups away and brings it back. While it is away
 * the button has one dot for what waits in it, in the color that thing has
 * there. Two things can share a color, so its tooltip says which. In
 * developer mode it also counts the app's errors, at its lower left, clear of
 * the dot. On a Mac a press on it that moves moves the window, as the strip
 * around it does.
 */
function InboxToggle() {
  const [isOpen, setOpen] = useAtom(sidebarOpenAtom);
  const alert = useSidebarAlert(useNeedInSidebar());
  const waiting = isOpen || !alert ? undefined : ALERTS[alert];
  const action = isOpen ? "Hide the sidebar" : "Show the sidebar";
  const label = waiting ? `${action} · ${waiting.words}` : action;
  const errorCount = useSidebarErrorCount();
  const showsErrors = !isOpen && errorCount > 0;
  const windowDrag = useWindowDragPress();
  return (
    <ToolbarTooltip chord="toggleSidebar" label={label}>
      <Button
        aria-label={
          showsErrors
            ? `${label}, ${errorCount} ${errorCount === 1 ? "error" : "errors"}`
            : label
        }
        className="relative size-7 shrink-0 rounded-md text-muted-foreground/70"
        data-sidebar-toggle=""
        onClick={(event) => {
          if (!windowDrag.endedInDrag(event)) {
            setOpen(!isOpen);
          }
        }}
        onPointerDown={windowDrag.onPointerDown}
        onPointerMove={windowDrag.onPointerMove}
        size="icon"
        variant="ghost-toolbar"
      >
        <IconWithDot dot={waiting?.dot} hasHalo shape="sidebar" size={16} />
        {showsErrors && (
          // Its right end stays put, so a longer count grows away from the dot.
          <span className="pointer-events-none absolute right-3.5 bottom-0 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-warning-500 px-0.75 text-[9px] leading-none font-bold text-white tabular-nums ring-2 ring-background">
            {errorCount}
          </span>
        )}
      </Button>
    </ToolbarTooltip>
  );
}

/**
 * Where the sidebar toggle stands: first in the leftmost side's tab strip,
 * just before its first tab, the same spot whether the sidebar is out or
 * away, centered on the strip as its tabs are, and as far from the pane's
 * side (6px) as from its top, so its hover follows the pane's corner.
 */
function SidebarToggleSlot({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center pr-1 pl-1.5">{children}</div>
  );
}

/** The sidebar toggle in its slot at the start of the leftmost tab strip. */
export function SidebarToggle() {
  return (
    <SidebarToggleSlot>
      <InboxToggle />
    </SidebarToggleSlot>
  );
}

function showTrafficLights(isShown: boolean) {
  if (isMacOS()) {
    void safe(rpcClient.utils.showTrafficLights.call({ isShown }));
  }
}

/**
 * The Mac's traffic lights go and come back with the sidebar, so a window
 * whose sidebar is away has its top left to its tabs. They stay where
 * something else has that corner: over setup, in full screen, whose dropped
 * title bar has them, and on what stands in for the window once it has
 * crashed, which this is gone from.
 */
export function TrafficLightsWithSidebar() {
  const isSidebarOpen = useAtomValue(sidebarOpenAtom);
  const isSetupUp = useIsSetupUp();
  const { data: windowState } = useQuery(
    rpcClient.utils.live.windowState.experimental_liveOptions(),
  );
  const isFullScreen = windowState?.fullScreen ?? false;
  const isCornerTaken = isSetupUp || isFullScreen;
  const wasHiddenRef = useRef(false);

  useEffect(() => {
    if (isCornerTaken) {
      wasHiddenRef.current = false;
      showTrafficLights(true);
      return;
    }
    if (!isSidebarOpen) {
      wasHiddenRef.current = true;
      showTrafficLights(false);
      return;
    }
    if (!wasHiddenRef.current) {
      showTrafficLights(true);
      return;
    }
    const timer = setTimeout(() => {
      wasHiddenRef.current = false;
      showTrafficLights(true);
    }, LIGHTS_AFTER_SLIDE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isCornerTaken, isSidebarOpen]);

  useEffect(
    () => () => {
      showTrafficLights(true);
    },
    [],
  );
  return null;
}

/** The window's top left corner: the traffic lights on a Mac, the app's menu bar elsewhere. */
export function WindowCorner() {
  return isMacOS() ? <TrafficLightsWithSidebar /> : <AppMenuBar />;
}

/**
 * How far a Mac's sidebar top row starts from the window's left edge: past
 * the traffic lights, which keep their size whatever the app's zoom. A
 * window in full screen has no lights there, since the dropped title bar
 * has them, so the row starts where the list does.
 */
export function useSidebarTopInset() {
  const { data: windowState } = useQuery(
    rpcClient.utils.live.windowState.experimental_liveOptions(),
  );
  return windowState?.fullScreen ? "0.5rem" : "calc(5rem / var(--app-zoom, 1))";
}
