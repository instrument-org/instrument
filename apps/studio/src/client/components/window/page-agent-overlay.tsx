import { BorderSweep } from "@/client/components/shimmer-sweep";
import { Button } from "@/client/components/ui/button";
import { shakeInPlace } from "@/client/components/ui/dialog-dismiss";
import { useTargetsAgentActivity } from "@/client/hooks/use-target-agent-activity";
import { captureException } from "@/client/lib/capture-exception";
import { isPopupTarget } from "@/client/lib/popup-pool";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { type RPCInput, rpcClient } from "@/client/rpc/client";
import {
  type BrowserTargetId,
  browserTargetOf,
  type ChatId,
  TAKEOVER_WORDS,
} from "@instrument-org/workspace/client";
import { CursorClickIcon } from "@phosphor-icons/react/CursorClick";
import { HandIcon } from "@phosphor-icons/react/Hand";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef } from "react";
import { type WindowTab } from "@/client/atoms/window";

import { usePageWait } from "./page-wait";
import { agentIdOf } from "./tab-history";

/**
 * The overlay's box, its bottom corners cut to the side card's own
 * (`WINDOW_CARD`), which the page fills to its foot: the glow and the arc
 * inherit them, so their edges follow the card's corners rather than run on
 * square past them.
 */
const OVER_PAGE = "pointer-events-none absolute inset-0 z-10 rounded-b-pane";

const USING_WORDS = "Instrument is using this page";

/**
 * What a chat's page says about the agent over the page itself: while the
 * chat waits on the person there (`instrument window wait`), an amber glow
 * until they are in the page, whose banner (`PageWaitBanner`) says what to
 * do; while its agent is using the page, a glow, the arc round its edge and a
 * chip with Take over, which stops the chat and hands the page to the
 * person. Nothing otherwise.
 *
 * While the agent uses the page, presses, scrolls and right clicks meant for
 * the page stop at the overlay, so nothing the person does lands under the
 * agent or shows a hover there; a press shakes the chip, whose Take over is
 * the one way in. The waiting glow lets everything through, since there the
 * person is meant to act. A popup's page is a native view over all of this,
 * so main lays a copy of the glow and chip over it (`popup-agent-overlay.ts`).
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
  /** The page's tab: its own id is the page's, and agents name it by its agent id. */
  tab: WindowTab;
}) {
  const target = browserTargetOf(tab.id);
  // The chat whose running turn used the page, which Take over stops.
  const usingChat = useTargetsAgentActivity([target]).get(target);
  const tabId = agentIdOf(tab);
  const isWaiting = usePageWait(askingChat ?? usingChat, tabId) !== undefined;
  if (isWaiting) {
    return (
      // The fade is the box's, since the glow's own opacity breathes.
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
    );
  }
  return usingChat === undefined ? null : (
    <UsingOverlay tabId={tabId} target={target} usingChat={usingChat} />
  );
}

function UsingOverlay({
  tabId,
  target,
  usingChat,
}: {
  /** The page's tab, by the id agents name it by, which a take over names it by too. */
  tabId: string;
  target: BrowserTargetId;
  usingChat: ChatId;
}) {
  const takeOver = useMutation(
    rpcClient.workspace.session.takeOver.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t take over the page", { cause: error });
      },
    }),
  );

  const over = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  // A press on the page stops in the window's capture, ahead of the side
  // taking the keyboard for it (which would then send the keyboard into the
  // page) and of the window's own press handling. The chip takes its presses.
  useEffect(() => {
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
    const types = ["pointerdown", "mousedown", "contextmenu"] as const;
    for (const type of types) {
      window.addEventListener(type, refuse, { capture: true });
    }
    return () => {
      for (const type of types) {
        window.removeEventListener(type, refuse, { capture: true });
      }
    };
  }, []);

  // A popup's page covers this overlay, so main lays its own over it, drawn
  // as this one is, and hands back each press of its Take over.
  const popupTakeOver = useEffectEvent(() => {
    takeOver.mutate({ id: usingChat, tab: tabId });
  });
  useEffect(() => {
    if (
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
      words: { label: USING_WORDS, take: TAKEOVER_WORDS.take },
    };
    const controller = new AbortController();
    void overlayPopup(target, look, controller.signal, popupTakeOver);
    return () => {
      controller.abort();
    };
  }, [target]);

  return (
    <div className={cn(OVER_PAGE, "pointer-events-auto")} ref={over}>
      <div className="page-glow" ref={glow} />
      {/* Turned smoothly rather than at the card glint's 15 fps: across a
          whole page each step jumps the arc's head by about 100px, and the
          glow's breathing has the compositor drawing every frame anyway. */}
      <BorderSweep className="p-0.5 [--border-sweep-color:var(--brand-300)] after:[animation-timing-function:linear]" />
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
          <Button
            className="h-6 gap-1 rounded-full px-2 text-[12.5px]"
            disabled={takeOver.isPending}
            onClick={() => {
              takeOver.mutate({ id: usingChat, tab: tabId });
            }}
            size="sm"
            variant="ghost"
          >
            <HandIcon className="size-3.5" />
            {TAKEOVER_WORDS.take}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Has main lay its overlay over a popup's view until `signal` aborts,
 * calling `onTakeOver` for each press of its Take over.
 */
async function overlayPopup(
  target: BrowserTargetId,
  look: RPCInput["browser"]["popup"]["agentOverlay"]["look"],
  signal: AbortSignal,
  onTakeOver: () => void,
) {
  try {
    const presses = await rpcClient.browser.popup.agentOverlay.call(
      { look, targetId: target },
      { signal },
    );
    for await (const _press of presses) {
      onTakeOver();
    }
  } catch (error) {
    if (!signal.aborted) {
      captureException(error);
    }
  }
}
