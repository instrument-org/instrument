import { cssZoomOf } from "@/client/lib/middle-truncate";
import { cn } from "@/client/lib/utils";
import { useAtom, useAtomValue } from "jotai";
import { useReducedMotion } from "motion/react";
import {
  createContext,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { clamp } from "radashi";

import {
  currentDrag,
  dragAtom,
  dragPoint,
  pressToHold,
  useDragFrame,
  useDropTarget,
} from "./drag/session";
import { HELD_LOOK } from "./drag/tone";
import {
  keptPanelOrderAtom,
  nearestPlace,
  type PanelSectionId,
  panelOrderOf,
  withSectionMoved,
} from "./side-panel-order";

/** The space between two sections, in layout px (`gap-2`). */
const SECTION_GAP_PX = 8;

/** A section let go glides to its place as the sidebar's rows glide to theirs. */
const SETTLE = {
  duration: 200,
  easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
} as const;

/** A press on the heading of a section in the panel, which past the start lifts the section; none for a heading anywhere else. */
export const PressSectionContext = createContext<
  ((event: PointerEvent<HTMLElement>) => void) | undefined
>(undefined);

/**
 * The panel's sections in the person's order. One dragged by its heading
 * keeps to the column at the pointer's height, whole, and the others move
 * aside as a sidebar row's do, opening the place it would take. No section
 * leaves the panel, and none changes size by moving.
 */
export function PanelSections({
  contents,
  group,
}: {
  contents: Record<PanelSectionId, ReactNode>;
  group: string;
}) {
  const [kept, setKept] = useAtom(keptPanelOrderAtom);
  const order = panelOrderOf(kept);
  const listRef = useRef<HTMLDivElement>(null);
  const isReduced = useReducedMotion() === true;
  const drag = useAtomValue(dragAtom);
  const held =
    drag?.held.kind === "section" && drag.held.group === group
      ? drag.held
      : undefined;
  // Set as a section lands: the others stand where they moved aside to, so
  // they take their places at once.
  const [snaps, setSnaps] = useState(false);
  /** The section in the pointer's hand and where its top was last drawn, from the list's. */
  const hand = useRef<{ section: PanelSectionId; top: number }>(undefined);

  const elementOf = (section: PanelSectionId) =>
    listRef.current?.querySelector<HTMLElement>(
      `[data-panel-section="${section}"]`,
    );
  /** Where the held section's top is for a pointer at `y`, in the list's own px, within the list. */
  const topAt = (y: number, grabY: number, element: HTMLElement) => {
    const list = listRef.current;
    if (!list) {
      return 0;
    }
    return clamp(
      (y - grabY - list.getBoundingClientRect().top) / cssZoomOf(list),
      0,
      list.offsetHeight - element.offsetHeight,
    );
  };

  useDropTarget({
    land: (landed, landing) => {
      if (landed.kind === "section" && landing.kind === "section") {
        setSnaps(true);
        setKept(withSectionMoved(order, landed.section, landing.before));
      }
    },
    landingAt: (point, { grab, held: holding }) => {
      const element =
        holding.kind === "section" && holding.group === group
          ? elementOf(holding.section)
          : undefined;
      if (holding.kind !== "section" || !element) {
        return undefined;
      }
      // A section with nothing to show has no height, and no place to land by.
      const others = order.flatMap((section) => {
        const height = elementOf(section)?.offsetHeight ?? 0;
        return section === holding.section || height === 0
          ? []
          : [{ height: height + SECTION_GAP_PX, section }];
      });
      const place = nearestPlace(
        topAt(point.y, grab.y, element),
        others.map(({ height }) => height),
      );
      const before = others[place]?.section;
      return before === undefined
        ? { kind: "section" }
        : { before, kind: "section" };
    },
    rect: () =>
      listRef.current
        ? { height: innerHeight, left: 0, top: 0, width: innerWidth }
        : undefined,
    scrolls: {
      axis: "y",
      element: () => listRef.current?.parentElement,
    },
    takes: "section",
  });

  // Stood at the pointer every frame, never by drawing again.
  const stand = () => {
    const now = currentDrag();
    if (now?.held.kind !== "section" || now.held.group !== group) {
      return;
    }
    const { section } = now.held;
    const element = elementOf(section);
    if (!element) {
      return;
    }
    const top = topAt(dragPoint.y, now.grab.y, element);
    hand.current = { section, top };
    element.style.translate = `0 ${String(top - element.offsetTop)}px`;
  };
  useDragFrame(stand);
  const isHolding = held !== undefined;
  useLayoutEffect(() => {
    const last = hand.current;
    if (isHolding || !last) {
      return;
    }
    hand.current = undefined;
    const element = listRef.current?.querySelector<HTMLElement>(
      `[data-panel-section="${last.section}"]`,
    );
    if (!element) {
      return;
    }
    element.style.translate = "";
    if (!isReduced) {
      element.animate(
        [
          {
            translate: `0 ${String(last.top - element.offsetTop)}px`,
            zIndex: 10,
          },
          { translate: "0 0", zIndex: 10 },
        ],
        SETTLE,
      );
    }
  }, [isHolding, isReduced]);

  const from = held ? order.indexOf(held.section) : -1;
  const landing = drag?.landing?.kind === "section" ? drag.landing : undefined;
  const to =
    landing === undefined
      ? from
      : landing.before === undefined
        ? order.length
        : order.indexOf(landing.before);
  const shiftOf = (at: number) => {
    if (!held || at === from) {
      return 0;
    }
    return at < from && at >= to
      ? held.height
      : at > from && at < to
        ? -held.height
        : 0;
  };
  return (
    <div className="relative flex shrink-0 flex-col gap-2" ref={listRef}>
      {order.map((section, at) => {
        const isHeld = held?.section === section;
        const shift = shiftOf(at);
        return (
          <PressSectionContext
            key={section}
            value={(event) => {
              pressToHold(event, () => {
                const element = elementOf(section);
                if (!element) {
                  return undefined;
                }
                setSnaps(false);
                return {
                  group,
                  height: element.offsetHeight + SECTION_GAP_PX,
                  kind: "section",
                  section,
                };
              });
            }}
          >
            {/* Two boxes, so the held one's place at the pointer, set every
                frame, is never React's to write. */}
            <div
              className={cn(
                "relative flex shrink-0 flex-col has-[>div>div:only-child:empty]:hidden",
                isHeld && "z-10",
              )}
              data-panel-section={section}
            >
              <div
                className={cn(
                  "flex flex-col rounded-xl motion-reduce:transition-none",
                  isHeld
                    ? cn("rotate-1", HELD_LOOK)
                    : !snaps &&
                        "transition-[translate,rotate] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)]",
                )}
                style={
                  shift === 0
                    ? undefined
                    : { translate: `0 ${String(shift)}px` }
                }
              >
                {contents[section]}
              </div>
            </div>
          </PressSectionContext>
        );
      })}
    </div>
  );
}
