import { type Icon } from "@phosphor-icons/react";
import { Button } from "@/client/components/ui/button";
import { cn } from "@/client/lib/utils";
import {
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** Room kept between the column and the page's sides, in layout px. */
const GUTTER = 24;
/** The narrowest the column gets while the page has room for it (20rem). */
const MIN_WIDTH = 320;
/** The widest the column gets, past which its lines grow too long to read (40rem). */
const MAX_WIDTH = 640;

type ColumnPlace = { left: number; width: number };

/**
 * Where the column stands in the page's area: on the left edge of the
 * address field of the pane it is in (`data-address-field` in the pane's
 * `data-tab-pane`), as wide as the field, kept within the page's sides.
 * Undefined where the pane has no field.
 * Measured in layout px, so it lands where it should at any window zoom.
 */
function columnPlaceIn(root: HTMLElement): ColumnPlace | undefined {
  const field = root
    .closest("[data-tab-pane]")
    ?.querySelector("[data-address-field]");
  if (!(field instanceof HTMLElement)) {
    return undefined;
  }
  const rootBox = root.getBoundingClientRect();
  const fieldBox = field.getBoundingClientRect();
  if (rootBox.width === 0 || fieldBox.width === 0) {
    return undefined;
  }
  // `getBoundingClientRect` is in on-screen px and a length inside the zoom
  // root in layout px; the root's own two widths give the ratio between.
  const scale = root.offsetWidth / rootBox.width;
  const room = root.clientWidth;
  const width = Math.max(
    Math.min(fieldBox.width * scale, MAX_WIDTH),
    Math.min(MIN_WIDTH, room - 2 * GUTTER),
  );
  const left = Math.max(
    GUTTER,
    Math.min((fieldBox.left - rootBox.left) * scale, room - GUTTER - width),
  );
  return { left: Math.round(left), width: Math.round(width) };
}

/**
 * Calls `onPlace` with the column's place now and each time the page's
 * area or the address field changes size; returns what stops it.
 */
function watchColumnPlace(
  root: HTMLElement,
  onPlace: (place: ColumnPlace | undefined) => void,
): () => void {
  const field = root
    .closest("[data-tab-pane]")
    ?.querySelector("[data-address-field]");
  let last: ColumnPlace | undefined;
  const measure = () => {
    const next = columnPlaceIn(root);
    if (next?.left !== last?.left || next?.width !== last?.width) {
      last = next;
      onPlace(next);
    }
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  if (field) {
    observer.observe(field);
  }
  return () => {
    observer.disconnect();
  };
}

/** Follows the address field as the window, the pane or the row changes. */
function useColumnPlace() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ColumnPlace>();
  useLayoutEffect(() => {
    const root = rootRef.current;
    return root ? watchColumnPlace(root, setPlace) : undefined;
  }, []);
  return { place, rootRef };
}

/** One of the screen's buttons; the first one given is its filled main button. */
export type PageErrorAction = Omit<
  ComponentProps<typeof Button>,
  "size" | "variant"
> & { key: string };

/**
 * What a tab shows in place of a page it has none of: one that keeps
 * crashing, did not load, or whose certificate was refused. A column on the
 * toolbar's grid, starting on the address field's left edge a fixed gap
 * under the toolbar and as wide as the field: an icon, a heading, what
 * happened, then the main button first with the others after it.
 */
export function PageErrorLayout({
  actions,
  children,
  heading,
  icon: IconOf,
  isWarning = false,
  more,
}: {
  actions: PageErrorAction[];
  /** What happened and what to do, a paragraph each. */
  children?: ReactNode;
  heading: ReactNode;
  icon: Icon;
  /** Whether it warns about safety, which draws its icon in red. */
  isWarning?: boolean;
  /** What shows under the buttons, as a certificate warning's Advanced. */
  more?: ReactNode;
}) {
  const { place, rootRef } = useColumnPlace();
  return (
    <div
      className="absolute inset-0 overflow-y-auto bg-card scroll-fade-none"
      ref={rootRef}
    >
      <div
        className={cn(
          "flex flex-col items-start pt-24 pb-6 text-sm",
          !place && "mx-auto max-w-[40rem] px-6",
        )}
        style={
          place ? { marginLeft: place.left, width: place.width } : undefined
        }
      >
        <IconOf
          className={cn(
            "size-8 shrink-0",
            isWarning ? "text-destructive" : "text-muted-foreground",
          )}
        />
        <h2 className="mt-4 max-w-full text-xl/7 font-semibold break-words text-foreground select-text">
          {heading}
        </h2>
        {children && (
          <div className="mt-2 max-w-full space-y-2 break-words text-muted-foreground select-text">
            {children}
          </div>
        )}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          {actions.map(({ key, ...action }, index) => (
            <Button
              key={key}
              size="sm"
              variant={index === 0 ? "brand" : "ghost-muted"}
              {...action}
            />
          ))}
        </div>
        {more}
      </div>
    </div>
  );
}
