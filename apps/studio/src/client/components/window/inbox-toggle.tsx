import { HAS_DEVELOPER_STRIP } from "@/client/atoms/developer-strip";
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { useWindowDragPress } from "@/client/hooks/use-window-drag-press";
import { useSidebarAlert } from "@/client/hooks/use-sidebar-alert";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { SidebarSimpleIcon } from "@phosphor-icons/react/SidebarSimple";
import { useQuery } from "@tanstack/react-query";
import { AppMenuBar } from "./app-menu-bar";
import { chatListOptions } from "./chat-list-query";
import { BadgedIcon } from "./chat-mark";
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

const ALERT_DOT = {
  problem: "bg-destructive",
  unread: "bg-brand-500",
  warning: "bg-warning-500",
} as const;

const ALERT_HALO = {
  problem: "border-destructive",
  unread: "border-brand-500",
  warning: "border-warning-500",
} as const;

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
 * the button has one mark for what waits in it, the one that thing has there:
 * a dot in the color of an amber pill in its top row or foot, of the ?'s red
 * dot or of a chat's unread dot, or the badge of a chat that waits on the
 * person or stopped short, so opening it shows what the mark meant. In
 * developer mode it also counts the app's errors, at its lower left, clear of
 * the dot and the badge at its right. On a Mac a press on it that moves
 * moves the window, as the strip around it does.
 */
function InboxToggle() {
  const [isOpen, setOpen] = useAtom(sidebarOpenAtom);
  const alert = useSidebarAlert(useNeedInSidebar());
  const isBadge = alert === "asking" || alert === "stopped";
  const badge = isBadge ? alert : undefined;
  const dot = isBadge ? null : alert;
  // Keyed to the dot itself, so the sidebar going away shows a waiting
  // one still; only one that arrives while it is away springs in.
  const { dotRef, haloRef } = useDotArrival(dot !== null);
  const label = isOpen ? "Hide the sidebar" : "Show the sidebar";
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
        <BadgedIcon badge={isOpen ? undefined : badge} size={16}>
          <SidebarSimpleIcon className="size-4" />
        </BadgedIcon>
        {showsErrors && (
          // Its right end stays put, so a longer count grows away from the badge.
          <span className="pointer-events-none absolute right-3.5 bottom-0 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-warning-500 px-0.75 text-[9px] leading-none font-bold text-white tabular-nums ring-2 ring-background">
            {errorCount}
          </span>
        )}
        {!isOpen && dot && (
          <>
            <span
              className={cn(
                "pointer-events-none absolute top-1 right-1 size-2 rounded-full border-[1.5px] opacity-0",
                ALERT_HALO[dot],
              )}
              ref={haloRef}
            />
            <span
              className={cn(
                // Ringed in the strip's own ground, which is the card's.
                "absolute top-1 right-1 size-2 rounded-full ring-2 ring-background",
                ALERT_DOT[dot],
              )}
              ref={dotRef}
            />
          </>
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
export function SidebarToggleSlot({ children }: { children: ReactNode }) {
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
