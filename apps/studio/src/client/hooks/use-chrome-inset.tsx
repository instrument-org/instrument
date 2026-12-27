import { createContext, type ReactNode, useContext } from "react";

/**
 * Px of window chrome across the top of the window that floating content
 * has to stay out of.
 *
 * Zero unless a window says otherwise: a component rendered on its own in a
 * test has no window around it at all.
 */
const ChromeInsetContext = createContext(0);

export function ChromeInsetProvider({
  children,
  top,
}: {
  children: ReactNode;
  top: number;
}) {
  return <ChromeInsetContext value={top}>{children}</ChromeInsetContext>;
}

/** Px every floating primitive keeps from each edge of the window. */
const WINDOW_EDGE_MARGIN = 8;

type CollisionPadding = number | Partial<Record<CollisionSide, number>>;
type CollisionSide = "top" | "right" | "bottom" | "left";

/**
 * The `collisionPadding` every floating primitive in this window is given, which
 * keeps menus, popovers and tooltips a margin clear of each window edge, and
 * below the toolbar instead of over the window controls sitting in it. macOS
 * draws its traffic lights above the web contents, so a menu reaching that far
 * is not merely ugly there: the part of it under the buttons cannot be clicked
 * at all.
 *
 * Radix hands this padding to the same `size` middleware that publishes
 * `--radix-*-content-available-height`, which is what every one of these
 * primitives already caps its height against. So the band is subtracted from
 * the room a menu believes it has, and a menu too tall for what is left
 * shortens and scrolls rather than growing into it -- no measuring of our own,
 * and no exception for the composer menus, which turn Radix's collision
 * handling off and lean on that cap alone.
 *
 * A caller's own `padding` raises a side, never lowers it below the window's.
 */
export function useChromeCollisionPadding(
  padding?: CollisionPadding,
): Record<CollisionSide, number> {
  const top = useContext(ChromeInsetContext);
  const edge = WINDOW_EDGE_MARGIN;
  const own = (side: CollisionSide) =>
    (typeof padding === "number" ? padding : padding?.[side]) ?? 0;
  return {
    top: Math.max(top, edge, own("top")),
    right: Math.max(edge, own("right")),
    bottom: Math.max(edge, own("bottom")),
    left: Math.max(edge, own("left")),
  };
}
