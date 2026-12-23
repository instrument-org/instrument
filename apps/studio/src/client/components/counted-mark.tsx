import { createContext, type ReactNode } from "react";

/** How far the pill's left end sits inside the mark's right edge, in px. */
const INSIDE = 3;
const PILL_HEIGHT = 10;
/** The gap cut around the pill, so it reads on any row color. */
const GAP = 1.5;

/**
 * Whether the mark here stands for several things, so it shows their kind: no
 * one file's picture can stand for the rest (`FilePicture`).
 */
export const IsCountedContext = createContext(false);

/**
 * A mark standing for several things of one kind, with how many in a small
 * round gray pill at its lower right corner, its bottom on the mark's bottom
 * so it stays inside the mark's height wherever the marks are clipped. The
 * pill's left end stays put and more digits widen it outward, so the mark
 * keeps nearly all of its face. The pill cuts its outline out of the mark rather than painting a ring
 * in the row's color, so it sits right on a row at rest, under the pointer or
 * up. Gray, it stays apart from a chat's colored dot at the top right.
 */
export function CountedMark({
  children,
  count,
}: {
  children: ReactNode;
  count: number;
}) {
  if (count < 2) {
    return children;
  }
  const digits = String(count).length;
  const width = digits === 1 ? PILL_HEIGHT : 6 + digits * 4;
  const radius = PILL_HEIGHT / 2;
  // The cut is a circle around the pill's left end, which is the only part
  // of the pill over the mark.
  const cut = `radial-gradient(circle at calc(100% + ${radius - INSIDE}px) calc(100% - ${radius}px), transparent ${radius + GAP}px, #000 ${radius + GAP + 0.5}px)`;
  return (
    // The margin keeps the pill's overhang clear of the next mark.
    <span
      className="relative flex shrink-0"
      style={{ marginRight: width - INSIDE }}
    >
      <span className="flex" style={{ maskImage: cut }}>
        <IsCountedContext value>{children}</IsCountedContext>
      </span>
      <span
        className="absolute bottom-0 left-[calc(100%-3px)] flex h-2.5 items-center justify-center rounded-full bg-foreground/12 text-[8px] leading-none font-semibold text-foreground/70 tabular-nums"
        style={{ width }}
      >
        {count}
      </span>
    </span>
  );
}
