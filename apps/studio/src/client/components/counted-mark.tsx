import { type ReactNode } from "react";

/** How far the tag reaches past the mark's right and bottom edges, in px. */
const PAST_RIGHT = 6;
const PAST_BOTTOM = 4;
const TAG_HEIGHT = 11;
/** The gap cut around the tag, so it reads on any row color. */
const GAP = 1.5;

/**
 * A mark standing for several things of one kind, with how many in a small
 * gray tag over its lower right corner. The tag cuts its outline out of the
 * mark rather than painting a ring in the row's color, so it sits right on a
 * row at rest, under the pointer or up. Gray and square-cornered, it stays
 * apart from a chat's round colored dot at the top right.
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
  const width = digits === 1 ? TAG_HEIGHT : 5 + digits * 5.5;
  const cut = `${width - PAST_RIGHT + GAP}px ${TAG_HEIGHT - PAST_BOTTOM + GAP}px`;
  return (
    // The margin keeps the tag's overhang clear of the next mark.
    <span className="relative mr-1.5 flex shrink-0">
      <span
        className="flex"
        style={{
          maskComposite: "exclude",
          maskImage: "linear-gradient(#000 0 0), linear-gradient(#000 0 0)",
          maskPosition: "0 0, 100% 100%",
          maskRepeat: "no-repeat",
          maskSize: `100% 100%, ${cut}`,
        }}
      >
        {children}
      </span>
      <span
        className="absolute -right-1.5 -bottom-1 flex h-2.75 items-center justify-center rounded-[3px] bg-foreground/12 text-[9px] leading-none font-semibold text-foreground/75 tabular-nums"
        style={{ width }}
      >
        {count}
      </span>
    </span>
  );
}
