import {
  followSlotsThrough,
  placeSlotsAgain,
} from "@/client/hooks/use-browser-slot";
import { holdPageWidths } from "@/client/lib/page-width-hold";
import { type RefObject, useLayoutEffect, useRef } from "react";

const GLIDE_MS = 220;
const GLIDE_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Where the side that stays shows in the row, in px from its left, and the glide taking it there. */
interface Shown {
  glide?: { animation: Animation; from: number };
  key: number;
  left: number;
}

/**
 * Glides the side that stays, while the other is held by its gripper, from
 * place to place: into the held side's place as that is held over its own,
 * and back. It is the one thing that moves by itself. Let go, the sides are
 * laid out where they show, so nothing moves then, and a glide cut short
 * finishes from where it was.
 */
export function useSideGlide({
  row,
  stays,
}: {
  row: RefObject<HTMLElement | null>;
  /** The side that stays: its key, where it is laid out and where it shows. */
  stays:
    | undefined
    | { at: 0 | 1; key: number; laidOutAt: number; showsAt: number };
}) {
  const shown = useRef<Shown>(undefined);
  const { at, key, laidOutAt, showsAt } = stays ?? {};
  useLayoutEffect(() => {
    const was = shown.current;
    const progress = was?.glide?.animation.effect?.getComputedTiming().progress;
    was?.glide?.animation.cancel();
    shown.current = undefined;
    if (
      at === undefined ||
      key === undefined ||
      laidOutAt === undefined ||
      showsAt === undefined
    ) {
      return;
    }
    const now: Shown = { key, left: showsAt };
    shown.current = now;
    let from = laidOutAt;
    if (was?.key === key) {
      from =
        was.glide && typeof progress === "number"
          ? was.glide.from + (was.left - was.glide.from) * progress
          : was.left;
    }
    const place = row.current?.children[at];
    if (
      from === showsAt ||
      !place ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const animation = place.animate(
      [
        { translate: `${from - laidOutAt}px` },
        { translate: `${showsAt - laidOutAt}px` },
      ],
      { duration: GLIDE_MS, easing: GLIDE_EASING },
    );
    now.glide = { animation, from };
    followSlotsThrough(animation);
  }, [at, key, laidOutAt, row, showsAt]);
  // The held side's page goes with it as it is lifted out of its place and
  // comes back.
  const isHeld = stays !== undefined;
  useLayoutEffect(() => {
    placeSlotsAgain();
  }, [isHeld]);
}

/**
 * Glides a lone side aside for the side something held at its edge would
 * make, and back. The room it leaves is a margin at that end (`side`), and
 * what glides is its own width, to `beside`, so a side panel stepping out
 * at the same time moves it no further and back. Its page is laid out once,
 * at the width it ends at. With two sides it moves nothing, so a drop that
 * makes the second leaves the first where it had moved to.
 */
export function useMoveAside({
  beside,
  isLone,
  row,
  side,
}: {
  /** How wide the lone side is beside the one to come, in px; none with nothing held there. */
  beside: number | undefined;
  isLone: boolean;
  row: RefObject<HTMLElement | null>;
  /** The end the room is left at. */
  side: 0 | 1 | undefined;
}) {
  /** Where it was last left: how wide, from which end, and how wide it is with nothing held there. */
  const was = useRef<{ alone: number; side: 0 | 1; width: number }>(undefined);
  useLayoutEffect(() => {
    const place = row.current?.firstElementChild;
    const from = was.current;
    was.current = undefined;
    if (!isLone || !row.current || !place) {
      return;
    }
    const end = side ?? from?.side;
    if (end === undefined) {
      return;
    }
    const alone = from?.alone ?? row.current.offsetWidth;
    const start = from?.side === end ? from.width : alone;
    const width = beside ?? alone;
    if (beside !== undefined) {
      was.current = { alone, side: end, width };
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const { isGliding, stop } = glideWidth(place, row.current, {
      end,
      from: start,
      to: width,
    });
    return () => {
      // One cut short goes on from where it was.
      if (isGliding()) {
        const now = place.getBoundingClientRect().width;
        was.current = { alone, side: end, width: now };
      }
      stop();
    };
  }, [beside, isLone, row, side]);
}

/** Glides a lone side's place from one width to another, the room it leaves at `end` of its row. */
function glideWidth(
  place: Element,
  row: Element,
  { end, from, to }: { end: 0 | 1; from: number; to: number },
) {
  const margin = (width: number) => ({
    [end === 0 ? "marginLeft" : "marginRight"]: `calc(100% - ${width}px)`,
  });
  let animation: Animation | undefined;
  const letPagesGo = holdPageWidths(
    // As the glide leaves it, for a rail that slides with it to read.
    () => {
      const at = animation?.currentTime;
      if (animation && at !== undefined) {
        animation.currentTime = GLIDE_MS * 2 - 0.01;
      }
      return () => {
        if (animation && at !== undefined) {
          animation.currentTime = at;
        }
      };
    },
    end === 0 ? "left" : "right",
    row,
  );
  // It stands at its end as long again, until a panel's slide has landed.
  const glide = place.animate(
    [
      { ...margin(from), easing: GLIDE_EASING },
      { ...margin(to), offset: 0.5 },
      margin(to),
    ],
    GLIDE_MS * 2,
  );
  animation = glide;
  glide.addEventListener("finish", letPagesGo, { once: true });
  followSlotsThrough(glide);
  return {
    isGliding: () => glide.playState === "running",
    stop: () => {
      glide.cancel();
      letPagesGo();
    },
  };
}
