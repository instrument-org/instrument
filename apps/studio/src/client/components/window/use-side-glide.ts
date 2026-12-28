import {
  followSlotsThrough,
  placeSlotsAgain,
} from "@/client/hooks/use-browser-slot";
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
