import { isWindowHeld } from "@/client/atoms/tab-navigation-block";
import { steppableAt } from "@/client/lib/history-surfaces";
import { keepListening } from "@/client/lib/keep-listening";
import { sideUnder } from "@/client/lib/keyboard-place";
import { pageOfGuest } from "@/client/lib/page-keyboard";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { keepsSwipe, type TrackpadSwipe } from "@/shared/trackpad-swipe";
import { ArrowLeftIcon } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { useEffect, useState } from "react";

import { runSwipe } from "./use-window-commands";

/** How long a page may take to say whether it keeps the swipe, before one too busy to answer is taken not to. */
const PAGE_ANSWERS_MS = 250;

/** The part of the window the arrow slides in from an edge of, in CSS px. */
type Room = { height: number; left: number; top: number; width: number };

/**
 * The arrow a two-finger swipe pulls in from the edge of what it is over, as
 * Chrome's does, and the step back or forward once it is let go all the way
 * in. Nothing shows, and the scroll goes back to the page, where there is
 * nowhere to go that way, where the page keeps such swipes for itself, and
 * with a dialog open.
 */
export function TrackpadSwipeArrow() {
  const [arrow, setArrow] = useState<null | {
    isLeaving: boolean;
    room: Room;
    swipe: TrackpadSwipe;
  }>(null);
  useEffect(() => {
    if (!isMacOS()) {
      return;
    }
    const controller = new AbortController();
    // The swipe under way: where it may show, once that is known, and what
    // it last said meanwhile.
    let current:
      | undefined
      | { id: number; latest: TrackpadSwipe; room: null | Room | undefined };
    const show = ({ latest, room }: { latest: TrackpadSwipe; room: Room }) => {
      if (latest.state === "pulling") {
        setArrow({ isLeaving: false, room, swipe: latest });
        return;
      }
      current = undefined;
      setArrow((last) => last && { ...last, isLeaving: true });
      if (latest.state === "released" && latest.progress >= 1) {
        runSwipe({
          at: { x: latest.x, y: latest.y },
          direction: latest.direction,
        });
      }
    };
    const begin = async (swipe: TrackpadSwipe) => {
      const begun: NonNullable<typeof current> = {
        id: swipe.id,
        latest: swipe,
        room: undefined,
      };
      current = begun;
      const room = await roomFor(swipe);
      if (current !== begun) {
        return;
      }
      begun.room = room;
      if (room) {
        show({ latest: begun.latest, room });
      } else if (begun.latest.state === "pulling") {
        await rpcClient.window.refuseTrackpadSwipe.call();
      }
    };
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.window.events.trackpadSwipe.call(undefined, { signal }),
      onEach: (swipe) => {
        if (current?.id === swipe.id) {
          current.latest = swipe;
          if (current.room) {
            show({ latest: swipe, room: current.room });
          }
        } else if (swipe.state === "pulling") {
          void begin(swipe).catch(() => {
            current = undefined;
          });
        }
      },
    });
    return () => {
      controller.abort();
    };
  }, []);

  if (!arrow) {
    return null;
  }
  const { isLeaving, room, swipe } = arrow;
  const isBack = swipe.direction === "back";
  const isReady = swipe.progress >= 1;
  const Icon = isBack ? ArrowLeftIcon : ArrowRightIcon;
  // Out past the edge at 0, and clear of it at 1.
  const outBy = (1 - swipe.progress) * 130;
  return (
    <div
      aria-hidden
      // oxlint-disable-next-line studio/float-outside-tab -- drawn once per window, outside every tab
      className="pointer-events-none fixed z-(--layer-float) flex items-center overflow-hidden"
      data-ready={isReady ? "" : undefined}
      data-slot="trackpad-swipe-arrow"
      style={{ ...room, justifyContent: isBack ? "flex-start" : "flex-end" }}
    >
      <div
        className={cn(
          "mx-3 flex size-11 items-center justify-center rounded-full border shadow-md",
          "transition-[background-color,border-color,color,opacity] duration-150",
          isReady
            ? "border-transparent bg-brand-600 text-brand-foreground"
            : "bg-popover text-muted-foreground",
          isLeaving && "opacity-0",
        )}
        onTransitionEnd={() => {
          if (isLeaving) {
            setArrow((last) => (last?.isLeaving ? null : last));
          }
        }}
        style={{ transform: `translateX(${String(isBack ? -outBy : outBy)}%)` }}
      >
        <Icon className="size-5" weight="bold" />
      </div>
    </div>
  );
}

/** Where a swipe's arrow shows, or null where the swipe has nothing to do. */
async function roomFor({ direction, x, y }: TrackpadSwipe) {
  const over = document.elementFromPoint(x, y);
  if (!over || isWindowHeld()) {
    return null;
  }
  const page = pageOfGuest(over);
  const steps = steppableAt(over, sideUnder(over, page), direction);
  if (!steps) {
    return null;
  }
  const { height, left, top, width } = (
    page ? over : steps
  ).getBoundingClientRect();
  const isKept = page
    ? await Promise.race([
        rpcClient.browser.pageKeepsSwipe
          .call({ targetId: page, x: x - left, y: y - top })
          .catch(() => false),
        new Promise<boolean>((resolve) => {
          // oxlint-disable-next-line studio/no-loose-timers -- it only settles this race, and does nothing once the page has answered
          setTimeout(resolve, PAGE_ANSWERS_MS, false);
        }),
      ])
    : keepsSwipe(x, y);
  return isKept ? null : { height, left, top, width };
}
