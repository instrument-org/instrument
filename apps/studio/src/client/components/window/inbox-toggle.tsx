import { HAS_DEVELOPER_STRIP } from "@/client/atoms/developer-strip";
import { openSettings } from "@/client/atoms/settings-modal";
import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { ErrorsPanel } from "@/client/components/developer-strip/developer-errors";
import { StripPopover } from "@/client/components/developer-strip/strip-popover";
import {
  type DotTone,
  IconWithDot,
} from "@/client/components/icons/icon-with-dot";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/client/components/ui/hover-card";
import { Popover, PopoverAnchor } from "@/client/components/ui/popover";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { useAppAlerts } from "@/client/hooks/use-sidebar-alert";
import { useWindowDragPress } from "@/client/hooks/use-window-drag-press";
import { showsFocusRing } from "@/client/lib/focus-ring";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type ChatNeed } from "@/shared/chat-need";
import { safe } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { AppMenuBar } from "./app-menu-bar";
import { APP_ALERT_WORDS, SidebarButtonCard } from "./sidebar-button-card";
import { useWaitingChats } from "./use-waiting-chats";

/**
 * How long after the sidebar starts to slide out the traffic lights come
 * back: past the moment its toggle, which rides its edge, is clear of them.
 */
const LIGHTS_AFTER_SLIDE_MS = 120;

/** Whether the first-time card about the hidden sidebar (`SidebarHiddenHint`) has the place under the button. */
function isHiddenHintUp() {
  return document.querySelector("[data-sidebar-hidden-hint]") !== null;
}

/** What the button says of the most pressing chat, for a screen reader. */
const NEED_WORDS: Record<ChatNeed, string> = {
  asking: "A chat needs you",
  stopped: "A chat stopped",
  unread: "New reply",
};

const NO_ERRORS = { total: 0, version: 0 };

/**
 * The errors counted beside the version in the sidebar's foot
 * (`DeveloperVersion`): none outside developer mode, or in a build whose band
 * along the window's foot counts them whether the sidebar is out or away.
 */
function useSidebarErrors() {
  const isDeveloperMode = useDeveloperMode();
  const isCounted = isDeveloperMode && !HAS_DEVELOPER_STRIP;
  const { data } = useQuery(
    rpcClient.utils.live.exceptions.experimental_liveOptions({
      enabled: isCounted,
    }),
  );
  return (isCounted && data) || NO_ERRORS;
}

/**
 * Puts the sidebar of tab groups away and brings it back. While it is away
 * the button has one mark for what waits in it: a dot for a chat, in the
 * color the chat's own dot has, or an exclamation mark for the app's own
 * trouble. The connection, an update that can't install and Help's problems
 * come before the chats, and developer mode's errors after them, so an error
 * never hides a chat. Hovering it opens a card that lists them all
 * (`SidebarButtonCard`), or its tooltip while nothing waits. On a Mac a press
 * on it that moves moves the window, as the strip around it does.
 */
function InboxToggle() {
  const [isOpen, setOpen] = useAtom(sidebarOpenAtom);
  const appAlerts = useAppAlerts();
  const chats = useWaitingChats();
  const errors = useSidebarErrors();
  const [isCardOpen, setCardOpen] = useState(false);
  const [isErrorListOpen, setErrorListOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const strongest = chats[0]?.need;
  const hasCard =
    !isOpen &&
    (appAlerts.length > 0 || strongest !== undefined || errors.total > 0);
  // Closed with what it listed, so the next thing to wait doesn't open it.
  if (isCardOpen && !hasCard) {
    setCardOpen(false);
  }
  if (isErrorListOpen && errors.total === 0) {
    setErrorListOpen(false);
  }
  const mark: DotTone | undefined = !hasCard
    ? undefined
    : appAlerts.length > 0
      ? "warning"
      : (strongest ?? "warning");
  const errorWords = `${errors.total} ${errors.total === 1 ? "error" : "errors"}`;
  const label = isOpen
    ? "Hide the sidebar"
    : [
        "Show the sidebar",
        ...appAlerts.map((alert) => APP_ALERT_WORDS[alert]),
        ...(strongest ? [NEED_WORDS[strongest]] : []),
        ...(errors.total > 0 ? [errorWords] : []),
      ].join(" · ");
  const windowDrag = useWindowDragPress();
  return (
    <>
      <HoverCard
        closeDelay={150}
        onOpenChange={(next) => {
          setCardOpen(next && hasCard && !isErrorListOpen && !isHiddenHintUp());
        }}
        open={isCardOpen}
        openDelay={300}
      >
        <ToolbarTooltip chord="toggleSidebar" isOff={hasCard} label={label}>
          <HoverCardTrigger
            asChild
            // Focus from a press is not a request to read the card, as with
            // a tooltip; a visible one is.
            onFocus={(event) => {
              if (!showsFocusRing(event.currentTarget)) {
                event.preventDefault();
              }
            }}
          >
            <Button
              aria-label={label}
              className="relative size-7 shrink-0 rounded-md text-muted-foreground/70"
              data-sidebar-toggle=""
              onClick={(event) => {
                if (!windowDrag.endedInDrag(event)) {
                  setOpen(!isOpen);
                }
              }}
              onPointerDown={(event) => {
                setCardOpen(false);
                windowDrag.onPointerDown(event);
              }}
              onPointerMove={windowDrag.onPointerMove}
              ref={buttonRef}
              size="icon"
              variant="ghost-toolbar"
            >
              <IconWithDot dot={mark} hasHalo shape="sidebar" size={16} />
            </Button>
          </HoverCardTrigger>
        </ToolbarTooltip>
        <HoverCardContent align="start" className="w-80 p-1" side="bottom">
          <SidebarButtonCard
            appAlerts={appAlerts}
            chats={chats}
            errors={errors}
            onClose={() => {
              setCardOpen(false);
            }}
            onShowErrors={() => {
              setCardOpen(false);
              setErrorListOpen(true);
            }}
            onShowSidebar={() => {
              setOpen(true);
            }}
          />
        </HoverCardContent>
      </HoverCard>
      <Popover onOpenChange={setErrorListOpen} open={isErrorListOpen}>
        <PopoverAnchor virtualRef={buttonRef} />
        <StripPopover
          align="start"
          className="flex h-105 w-190 font-sans"
          side="bottom"
          style={{ maxWidth: "90vw" }}
        >
          <ErrorsPanel
            label={errorWords}
            onViewLog={() => {
              setErrorListOpen(false);
              openSettings({
                diagnosticLog: true,
                setting: "diagnostic-log",
                tab: "About",
              });
            }}
            version={errors.version}
          />
        </StripPopover>
      </Popover>
    </>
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
