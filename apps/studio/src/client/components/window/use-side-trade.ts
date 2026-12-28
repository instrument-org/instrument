import { followSlotsThrough } from "@/client/hooks/use-browser-slot";
import { type RefObject, useLayoutEffect, useRef } from "react";

/** How long two sides take to trade places. */
const TRADE_MS = 220;

/** Where a side stands in the row, in px from its left, and the glide taking it there. */
interface StoodSide {
  glide?: { animation: Animation; from: number };
  left: number;
}

/**
 * Glides a split's two sides past each other whenever they trade places on
 * screen: held over each other by a gripper, let go or taken back, or
 * swapped from a menu. A swap let go lands where the sides already stand, so
 * nothing moves then, and one let go mid-glide finishes from where it was.
 */
export function useSideTrade({
  isTraded,
  keys,
  lefts,
  onTop,
  row,
}: {
  /** Whether the sides are shown in each other's places. */
  isTraded: boolean;
  /** The keys of the sides as laid out, or none where the group is not a split at rest. */
  keys: readonly number[];
  /** Where each side as laid out stands, and where it stands traded. */
  lefts: { own: readonly [number, number]; traded: readonly [number, number] };
  /** The side that passes over the other. */
  onTop: 0 | 1;
  row: RefObject<HTMLElement | null>;
}) {
  const stood = useRef(new Map<number, StoodSide>());
  const first = useRef<number>(undefined);
  const [left, right] = keys;
  const [ownLeft, ownRight] = lefts.own;
  const [tradedLeft, tradedRight] = lefts.traded;
  useLayoutEffect(() => {
    const before = stood.current;
    const firstBefore = first.current;
    const now = new Map<number, StoodSide>();
    stood.current = now;
    first.current = isTraded ? right : left;
    if (left === undefined || right === undefined) {
      return;
    }
    const isTrade =
      before.has(left) && before.has(right) && firstBefore !== first.current;
    const sides = [
      { at: 0, key: left, own: ownLeft, traded: tradedLeft },
      { at: 1, key: right, own: ownRight, traded: tradedRight },
    ];
    for (const { at, key, own, traded } of sides) {
      const to = isTraded ? traded : own;
      const was = before.get(key);
      const progress =
        was?.glide?.animation.effect?.getComputedTiming().progress;
      was?.glide?.animation.cancel();
      const from =
        was?.glide && typeof progress === "number"
          ? was.glide.from + (was.left - was.glide.from) * progress
          : was?.left;
      const place = row.current?.children[at];
      const isGliding = isTrade || typeof progress === "number";
      if (
        from === undefined ||
        from === to ||
        !isGliding ||
        !place ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        now.set(key, { left: to });
        continue;
      }
      const zIndex = at === onTop ? 1 : 0;
      const animation = place.animate(
        [
          { translate: `${from - own}px`, zIndex },
          { translate: `${to - own}px`, zIndex },
        ],
        { duration: TRADE_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      );
      now.set(key, { glide: { animation, from }, left: to });
      if (at === 0) {
        // The two glide together, so one of them times the pages of both.
        followSlotsThrough(animation);
      }
    }
  }, [
    isTraded,
    left,
    onTop,
    ownLeft,
    ownRight,
    right,
    row,
    tradedLeft,
    tradedRight,
  ]);
}
