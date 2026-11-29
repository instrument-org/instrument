import { cn } from "@/client/lib/utils";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

/**
 * A card's buttons in a row, or each on a line of its own when the row is too
 * narrow for all of them: stacked rather than wrapped into a ragged pair, and
 * never past the card's edge. Whether they fit is measured, not guessed from
 * a breakpoint, so a button added later or a longer label can't overflow.
 *
 * Stacked, each button is the card's width (`align="start"` keeps each at its
 * own width, for links) and loses its `ml-auto`/`mr-auto`.
 */
export function ButtonRow({
  align = "stretch",
  children,
  className,
}: {
  align?: "start" | "stretch";
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  // Every render, since a button can come or go or change its label: lay the
  // row out unstacked for a moment, before paint, and see whether it spills.
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) {
      return;
    }
    const measure = () => {
      const was = row.dataset.stacked;
      delete row.dataset.stacked;
      const spills = row.scrollWidth > row.clientWidth;
      if (was !== undefined) {
        row.dataset.stacked = was;
      }
      setStacked(spills);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  });
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-2 data-stacked:flex-col data-stacked:gap-1.5 data-stacked:*:mx-0",
        align === "stretch"
          ? "data-stacked:items-stretch"
          : "data-stacked:items-start",
        className,
      )}
      data-stacked={stacked ? "" : undefined}
      ref={ref}
    >
      {children}
    </div>
  );
}
