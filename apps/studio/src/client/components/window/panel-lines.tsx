import { useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useEffect, useState } from "react";

/** A row of the side panel: a mark, a name, and what stands at its end. */
export const PANEL_ROW =
  "flex h-7 w-full shrink-0 cursor-default items-center gap-2 rounded-lg px-2 text-left text-[13px] text-foreground/85 hover:bg-foreground/6 hover:text-foreground data-[state=open]:bg-foreground/6";

/**
 * The lines of a list in `scroller` to draw now, where each goes, and the
 * list's whole height. The virtualizer answers from one object that changes
 * under the same identity, which the React Compiler would memoize as never
 * changing, so it stays in this hook, which the compiler leaves alone, and
 * what it hands out are plain values a memoized caller compares.
 */
function useVirtualLines({
  count,
  estimateSize,
  getItemKey,
  inViewIndex,
  scroller,
}: {
  count: number;
  estimateSize: (index: number) => number;
  getItemKey: (index: number) => number | string;
  inViewIndex: number;
  scroller: HTMLDivElement | null;
}) {
  "use no memo";
  // oxlint-disable-next-line react/incompatible-library -- kept to this "use no memo" hook, which hands out plain values
  const virtualizer = useVirtualizer({
    count,
    estimateSize,
    getItemKey,
    getScrollElement: () => scroller,
    measureElement: (element) =>
      element instanceof HTMLElement ? element.offsetHeight : 0,
    observeElementRect: (instance, callback) => {
      const element = instance.scrollElement;
      if (!element) {
        return;
      }
      const measure = () => {
        callback({ height: element.offsetHeight, width: element.offsetWidth });
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    overscan: 8,
    paddingEnd: 16,
    // A line scrolled to stands clear of the fade at the scroller's ends.
    scrollPaddingEnd: 32,
    scrollPaddingStart: 32,
  });
  useEffect(() => {
    if (inViewIndex >= 0) {
      virtualizer.scrollToIndex(inViewIndex, { align: "auto" });
    }
  }, [inViewIndex, virtualizer]);
  return {
    items: virtualizer.getVirtualItems(),
    measureElement: virtualizer.measureElement,
    totalSize: virtualizer.getTotalSize(),
  };
}

/**
 * The lines of a whole list in the side panel, in a scroller of their own,
 * drawing only the ones on screen and a few past it. `heightOf` is a line's
 * height in layout px until it is measured. The line `inViewId` names is
 * scrolled into view each time it is another one.
 */
export function PanelLines<T>({
  children,
  heightOf,
  idOf,
  inViewId,
  lines,
}: {
  children: (line: T) => ReactNode;
  heightOf: (line: T) => number;
  idOf: (line: T) => string;
  inViewId?: string | undefined;
  lines: readonly T[];
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { items, measureElement, totalSize } = useVirtualLines({
    count: lines.length,
    estimateSize: (index) => {
      const line = lines[index];
      return line === undefined ? 0 : heightOf(line);
    },
    getItemKey: (index) => {
      const line = lines[index];
      return line === undefined ? index : idOf(line);
    },
    inViewIndex:
      inViewId === undefined
        ? -1
        : lines.findIndex((line) => idOf(line) === inViewId),
    scroller,
  });
  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-fade-y [-webkit-app-region:no-drag]"
      ref={setScroller}
    >
      <div className="relative shrink-0" style={{ height: totalSize }}>
        {items.map((virtual) => {
          const line = lines[virtual.index];
          return line === undefined ? null : (
            <div
              className="absolute inset-x-0 top-0 flex flex-col"
              data-index={virtual.index}
              key={virtual.key}
              ref={measureElement}
              style={{ transform: `translateY(${virtual.start}px)` }}
            >
              {children(line)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
