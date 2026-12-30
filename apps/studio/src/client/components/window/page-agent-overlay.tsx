import { Button } from "@/client/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { shakeInPlace } from "@/client/components/ui/dialog-dismiss";
import { useTargetsAgentActivity } from "@/client/hooks/use-target-agent-activity";
import { captureException } from "@/client/lib/capture-exception";
import { useScreenTheme } from "@/client/lib/favicon-url";
import { isPopupTarget } from "@/client/lib/popup-pool";
import { cn } from "@/client/lib/utils";
import { type RPCInput, rpcClient } from "@/client/rpc/client";
import {
  type BrowserTargetId,
  browserTargetOf,
  type ChatId,
} from "@instrument-org/workspace/client";
import { CursorClickIcon } from "@phosphor-icons/react/CursorClick";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { atom, useAtom, useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useRef } from "react";
import { type WindowTab } from "@/shared/window/window-tab";

import { pageIdOfTab } from "./hosted-page";
import { OverPage } from "./over-page";
import { usePageWait } from "./page-wait";
import { useWindowTabs } from "./window-tabs";

/**
 * The overlay's box: the page's, in `OverPage`, with the page's corners, which
 * the glow inherits so its edges follow them.
 */
const OVER_PAGE = "pointer-events-none absolute inset-0 rounded-[inherit]";

// copy: neil
const USING_WORDS = "Instrument is using this page";
/** How long after its last event a scroll has ended, so the next one is another. */
const SCROLL_ENDS_MS = 200;
/** The chip's X: what pressing it lets the person do. */
const DISMISS_WORDS = "Use this page";

/**
 * Pages whose chip the person dismissed, each by the chat whose turn was
 * using it then. Kept outside the overlay, which only the tab that is up
 * draws, so a dismissal lasts the turn across tab switches.
 */
const dismissedAtom = atom<ReadonlyMap<BrowserTargetId, ChatId>>(new Map());

/**
 * Forgets each dismissal once its chat's turn no longer uses the page, so
 * the next turn there shows the chip, and blocks presses, again. Mounted
 * once per window.
 */
export function useForgetDismissedChips() {
  const { data: inUse } = useQuery(
    rpcClient.workspace.browser.live.inUse.experimental_liveOptions(),
  );
  const setDismissed = useSetAtom(dismissedAtom);
  useEffect(() => {
    if (inUse === undefined) {
      return;
    }
    setDismissed((dismissed) => {
      const kept = [...dismissed].filter(([target, chat]) =>
        inUse.some((use) => use.targetId === target && use.chatId === chat),
      );
      return kept.length === dismissed.size ? dismissed : new Map(kept);
    });
  }, [inUse, setDismissed]);
}

/**
 * What a chat's page says about the agent over the page itself: while the
 * chat waits on the person there (`instrument window wait`), an amber glow
 * until they are in the page, whose banner (`PageWaitBanner`) says what to
 * do; while its agent is using the page, a glow and a chip whose X dismisses
 * it. Nothing otherwise.
 *
 * While the agent uses the page and the chip is up, presses, scrolls and
 * right clicks meant for the page stop at the overlay, so a stray press never
 * lands under the agent or shows a hover there; a press or a scroll shakes the
 * chip, whose X is the way in. Dismissing it lets everything through for the rest
 * of the turn, with the agent still at work, and leaves the glow as the sign
 * of it. The waiting glow lets everything through, since there the
 * person is meant to act. A popup's page is a native view over all of this,
 * so main lays a copy of the glow and chip over it (`popup-agent-overlay.ts`),
 * which goes as the chip is dismissed.
 */
export function PageAgentOverlay({
  askingChat,
  hasKeyboard,
  tab,
}: {
  /** The chat that may be waiting on the person in the page: the one that opened it, else the chat up in its group. */
  askingChat: ChatId | undefined;
  /** Whether the page's side has the keyboard: the person is in the page, where the waiting glow steps aside. */
  hasKeyboard: boolean;
  /** The tab up: a page tab, or a file tab whose viewer draws its page (`pageIdOfTab`). Agents name it by its id. */
  tab: WindowTab;
}) {
  const { allTabs } = useWindowTabs();
  const pageId = pageIdOfTab(allTabs, tab);
  const target = pageId === undefined ? undefined : browserTargetOf(pageId);
  // The chat whose running turn used the page, which Take over stops.
  const activity = useTargetsAgentActivity(target ? [target] : []);
  const usingChat = target === undefined ? undefined : activity.get(target);
  const tabId = tab.id;
  const isWaiting = usePageWait(askingChat ?? usingChat, tabId) !== undefined;
  // A file tab's page is drawn inside its screen.
  const waitsForPage = tab.kind !== "page";
  if (target === undefined) {
    return null;
  }
  if (isWaiting) {
    return (
      <OverPage target={target} waitsForPage={waitsForPage}>
        {/* The fade is the box's, since the glow's own opacity breathes. */}
        <div
          className={cn(
            OVER_PAGE,
            "transition-opacity duration-300",
            hasKeyboard && "opacity-0",
          )}
          data-page-wait-glow={hasKeyboard ? "away" : "shown"}
        >
          <div className="page-glow" data-tone="waiting" />
        </div>
      </OverPage>
    );
  }
  return usingChat === undefined ? null : (
    <OverPage target={target} waitsForPage={waitsForPage}>
      <UsingOverlay target={target} usingChat={usingChat} />
    </OverPage>
  );
}

function UsingOverlay({
  target,
  usingChat,
}: {
  target: BrowserTargetId;
  usingChat: ChatId;
}) {
  const [dismissed, setDismissed] = useAtom(dismissedAtom);
  const isDismissed = dismissed.get(target) === usingChat;
  const dismiss = () => {
    setDismissed((now) => new Map(now).set(target, usingChat));
  };

  const over = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  // While the chip is up, a press on the page stops in the window's capture,
  // ahead of the side taking the keyboard for it (which would then send the
  // keyboard into the page) and of the window's own press handling. The chip
  // takes its presses.
  useEffect(() => {
    if (isDismissed) {
      return;
    }
    const refuse = (event: Event) => {
      const pressed = event.target;
      if (
        !(pressed instanceof Node) ||
        !over.current?.contains(pressed) ||
        chip.current?.contains(pressed)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "pointerdown" && chip.current) {
        shakeInPlace(chip.current);
      }
    };
    // One shake for a whole scroll, whose events come many a second and go on
    // as it glides to a stop.
    let scrolledAt = Number.NEGATIVE_INFINITY;
    const shakeOnScroll = (event: WheelEvent) => {
      if (
        !(event.target instanceof Node) ||
        !over.current?.contains(event.target)
      ) {
        return;
      }
      const isNewScroll = event.timeStamp - scrolledAt > SCROLL_ENDS_MS;
      scrolledAt = event.timeStamp;
      if (isNewScroll && chip.current) {
        shakeInPlace(chip.current);
      }
    };
    const types = ["pointerdown", "mousedown", "contextmenu"] as const;
    for (const type of types) {
      window.addEventListener(type, refuse, { capture: true });
    }
    window.addEventListener("wheel", shakeOnScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      window.removeEventListener("wheel", shakeOnScroll, { capture: true });
      for (const type of types) {
        window.removeEventListener(type, refuse, { capture: true });
      }
    };
  }, [isDismissed]);

  // A popup's page covers this overlay, so main lays its own over it, drawn
  // as this one is, until its X is pressed: a view over the popup takes every
  // press, so a dismissed chip takes its glow with it there.
  const popupDismiss = useEffectEvent(dismiss);
  // Its colors are read from this one's, so a theme switch lays it again.
  const theme = useScreenTheme();
  useEffect(() => {
    if (
      isDismissed ||
      !isPopupTarget(target) ||
      !chip.current ||
      !glow.current ||
      !label.current
    ) {
      return;
    }
    const chipStyle = getComputedStyle(chip.current);
    const look = {
      chip: {
        background: chipStyle.backgroundColor,
        border: chipStyle.borderTopColor,
        color: chipStyle.color,
      },
      glow: getComputedStyle(glow.current).boxShadow,
      label: getComputedStyle(label.current).color,
      words: { dismiss: DISMISS_WORDS, label: USING_WORDS },
    };
    const controller = new AbortController();
    void overlayPopup(target, look, controller.signal, popupDismiss);
    return () => {
      controller.abort();
    };
  }, [isDismissed, target, theme]);

  return (
    <div
      className={cn(OVER_PAGE, !isDismissed && "pointer-events-auto")}
      ref={over}
    >
      <div className="page-glow" ref={glow} />
      {isDismissed ? null : (
        <div className="absolute inset-x-0 bottom-4 flex justify-center">
          <div
            className="flex h-8 items-center gap-1 rounded-full border border-border bg-background/95 pr-1 pl-3 text-[12.5px] shadow-md"
            ref={chip}
            role="status"
          >
            <CursorClickIcon className="size-3.5 text-muted-foreground" />
            <span className="pr-1.5 text-foreground/80" ref={label}>
              {USING_WORDS}
            </span>
            <span aria-hidden className="h-4 w-px bg-border" />
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <Button
                  aria-label={DISMISS_WORDS}
                  className="size-6 rounded-full"
                  onClick={dismiss}
                  size="icon-sm"
                  variant="ghost"
                >
                  <XIcon className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">{DISMISS_WORDS}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Has main lay its overlay over a popup's view until `signal` aborts,
 * calling `onDismiss` for a press of its X.
 */
async function overlayPopup(
  target: BrowserTargetId,
  look: RPCInput["browser"]["popup"]["agentOverlay"]["look"],
  signal: AbortSignal,
  onDismiss: () => void,
) {
  try {
    const presses = await rpcClient.browser.popup.agentOverlay.call(
      { look, targetId: target },
      { signal },
    );
    for await (const _press of presses) {
      onDismiss();
    }
  } catch (error) {
    if (!signal.aborted) {
      captureException(error);
    }
  }
}
