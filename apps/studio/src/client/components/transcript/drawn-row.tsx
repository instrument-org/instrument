import {
  type ComponentProps,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { GOING } from "./card-motion";
import { type RowEdges } from "./row-gaps";

/** What each row turned out to draw where that isn't what was expected of it, by id. */
export type DrawnRows = ReadonlyMap<string, RowEdges>;

type OnDraws = (id: string, edges: RowEdges | undefined) => void;

const NONE: DrawnRows = new Map();

/** The rows of a list that draw other than expected, as each `DrawnRow` says. */
export function useDrawnRows(): { drawn: DrawnRows; onDraws: OnDraws } {
  const [drawn, setDrawn] = useState(NONE);
  const onDraws = useCallback<OnDraws>((id, edges) => {
    setDrawn((before) => {
      if (isSame(before.get(id), edges)) {
        return before;
      }
      const next = new Map(before);
      if (edges === undefined) {
        next.delete(id);
      } else {
        next.set(id, edges);
      }
      return next;
    });
  }, []);
  return { drawn, onDraws };
}

/**
 * One row with the gap over it (`rowGaps`), which goes with the row when it
 * draws nothing. Only the page knows what some rows come to: a card that has
 * moved over the reply box draws nothing, and a note is a line or a box. So
 * the row reads its own elements as they come and go, and says where they
 * aren't what `expected` says, before the browser paints.
 */
export function DrawnRow({
  children,
  expected,
  gap,
  id,
  mayBeBox = false,
  onDraws,
  ref,
  style,
  ...props
}: Omit<ComponentProps<"div">, "className" | "id"> & {
  expected: Exclude<RowEdges, "nothing">;
  gap: number;
  /** Its key in `drawn`. */
  id: string;
  /** It is a box where one is the first or last thing in it, and otherwise as expected. */
  mayBeBox?: boolean;
  onDraws: OnDraws;
}) {
  const own = useRef<HTMLDivElement>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(
    ref,
    () => own.current,
  );
  const { bottom, top } = expected;
  useLayoutEffect(() => {
    const row = own.current;
    if (!row) {
      return;
    }
    const read = (): RowEdges | undefined => {
      if (row.childElementCount === 0) {
        return "nothing";
      }
      const edges = {
        bottom: mayBeBox && isBoxAt(row, "lastElementChild") ? "box" : bottom,
        top: mayBeBox && isBoxAt(row, "firstElementChild") ? "box" : top,
      } as const;
      return isSame(edges, { bottom, top }) ? undefined : edges;
    };
    let said = read();
    onDraws(id, said);
    const observer = new MutationObserver(() => {
      const edges = read();
      if (!isSame(edges, said)) {
        said = edges;
        // In the frame the row changed, or the rows under it paint at the old
        // gap and then move.
        flushSync(() => {
          onDraws(id, edges);
        });
      }
    });
    observer.observe(row, { childList: true, subtree: mayBeBox });
    return () => {
      observer.disconnect();
    };
  }, [bottom, id, mayBeBox, onDraws, top]);
  return (
    <div
      {...props}
      className="flex min-w-0 shrink-0 flex-col empty:hidden"
      ref={own}
      style={{ ...style, marginTop: gap }}
    >
      {children}
    </div>
  );
}

/** What stands in a box of its own, whatever row it is in. */
const BOXES = ".chat-box, [data-video-box]";

/** Whether the first or last thing in a row, however deep, is a box. One fading out over what took its place is passed over. */
function isBoxAt(
  row: HTMLElement,
  side: "firstElementChild" | "lastElementChild",
): boolean {
  const inward =
    side === "firstElementChild"
      ? "nextElementSibling"
      : "previousElementSibling";
  let at = row[side];
  while (at) {
    if (at.hasAttribute(GOING)) {
      at = at[inward];
    } else if (at.matches(BOXES)) {
      return true;
    } else {
      at = at[side];
    }
  }
  return false;
}

function isSame(one: RowEdges | undefined, other: RowEdges | undefined) {
  return (
    one === other ||
    (typeof one === "object" &&
      typeof other === "object" &&
      one.bottom === other.bottom &&
      one.top === other.top)
  );
}
