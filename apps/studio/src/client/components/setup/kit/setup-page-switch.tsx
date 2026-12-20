import {
  AnimatePresence,
  PresenceContext,
  useIsPresent,
  usePresence,
  usePresenceData,
} from "motion/react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { cn } from "@/client/lib/utils";

/** Which way setup last moved: on to a later page, or Back to an earlier one. */
type Direction = "back" | "forward";

/**
 * What a page's body reads to move: which way setup went, whether the
 * page arrived after setup was already on screen, so the first page shows
 * where it is rather than sliding in, and whether its picture is the one
 * the page before showed, moving into its new shape rather than sliding.
 */
const PageMotionContext = createContext<null | {
  arrived: boolean;
  direction: Direction;
  morph: boolean;
}>(null);

/**
 * The picture a switch's page last put up (`useHeroPieces`), so the next
 * page's picture can fly its pieces from it.
 */
const HeroRegistryContext = createContext<RefObject<HTMLElement | null> | null>(
  null,
);

export function useHeroRegistry() {
  return useContext(HeroRegistryContext);
}

/**
 * Whether the page being drawn is arriving with the picture of the page
 * before (`sharedHero`): its picture moves itself, and only the rest of
 * its body slides in.
 */
export function useHeroMorph(): boolean {
  const motion = useContext(PageMotionContext);
  const isPresent = useIsPresent();
  return isPresent && (motion?.morph ?? false);
}

/**
 * How the body of the page being drawn moves right now, as its
 * `data-page-motion`: in or out, by the way setup went, or nothing once it
 * is still. The styles (`globals.css`) slide it a short way and fade it,
 * on the compositor alone; with reduced motion they only fade it. The first
 * page shows where it is rather than sliding in.
 */
export type PageMotion = `${"in" | "out"}-${Direction}`;

export function usePageMotion(): PageMotion | undefined {
  const motion = useContext(PageMotionContext);
  const isPresent = useIsPresent();
  // A page leaving reads the way setup went next, which the switch hands
  // its leaving pages; its own context is from when it was shown.
  const leaving = usePresenceData() as Direction | undefined;
  if (!isPresent) {
    return `out-${leaving ?? motion?.direction ?? "forward"}`;
  }
  return motion?.arrived ? `in-${motion.direction}` : undefined;
}

/** Longest a leaving page waits for its body's slide before it goes anyway. */
const EXIT_MOST_MS = 400;

/** How long a leaving page's body takes to go (`setup-page-out-*` in `globals.css`). */
const EXIT_MS = 120;

/**
 * Switches between setup's pages, sliding each page's body in and the one
 * before out while the footer and the window's band stay put. `page` names
 * the page shown and `depth` how far into the flow it is, so a smaller depth
 * than the page before is Back. Setup's host switches its steps with it, and
 * a step whose own pages switch in its state nests one inside its page.
 * Going between two of the pages `sharedHero` names, the picture over the
 * title stays one picture and moves into the new page's shape.
 *
 * The page arriving mounts a frame after the page before starts leaving, so
 * the leaving slide is already running on the compositor while the new page
 * renders, and the new page waits only for what is left of that slide.
 */
export function SetupPageSwitch({
  children,
  depth,
  page,
  sharedHero,
}: {
  children: ReactNode;
  depth: number;
  page: string;
  sharedHero?: readonly string[];
}) {
  const parent = useContext(PageMotionContext);
  // A switch nested in a step moves the way its step does until it moves on
  // its own: in as the step arrives, and out as it leaves.
  const isPresent = useIsPresent();
  const parentDirection = usePresenceData() as Direction | undefined;
  const [shown, setShown] = useState({
    depth,
    direction: "forward" as Direction,
    // Whether the switch has moved since it mounted: until then its page
    // arrives only as its parent's does.
    moved: false,
    morph: false,
    page,
  });
  const heroes = useRef<HTMLElement | null>(null);
  // The page mounted, and when the page before it began to leave. A page
  // arriving with the picture before mounts at once: its picture flies from
  // where the picture before is drawn.
  const [mounted, setMounted] = useState<{ leftAt?: number; page: string }>({
    page,
  });
  if (shown.page !== page) {
    const morph =
      (sharedHero?.includes(shown.page) ?? false) &&
      (sharedHero?.includes(page) ?? false) &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setShown({
      ...shown,
      depth,
      direction: depth < shown.depth ? "back" : "forward",
      moved: true,
      morph,
      page,
    });
    if (morph) {
      setMounted({ page });
    }
  }
  const isMounted = mounted.page === page || shown.morph;
  useLayoutEffect(() => {
    if (mounted.page === page || shown.morph) {
      return;
    }
    const leftAt = performance.now();
    let timer = 0;
    // A frame for the leaving slide to reach the screen, then the mount.
    const frame = requestAnimationFrame(() => {
      // oxlint-disable-next-line studio/no-loose-timers -- leaves the frame callback so the mount runs after that frame's paint, with the leaving slide on screen
      timer = window.setTimeout(() => {
        setMounted({ leftAt, page });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [mounted.page, page, shown.morph]);
  const direction =
    (!isPresent || !shown.moved) && parentDirection
      ? parentDirection
      : shown.direction;
  const parentArrived = parent?.arrived ?? false;
  return (
    <HeroRegistryContext.Provider value={heroes}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Only a nested switch leaves with its step: setup's own fades out
        whole when it finishes. A nested one lets its page go as its step
        leaves, which is what runs the page's exit; kept, the page would be
        both present and leaving at once. */}
        <AnimatePresence
          custom={direction}
          initial={parentArrived}
          propagate={parent !== null}
        >
          {(parent === null || isPresent) && isMounted && (
            <PageMotionContext.Provider
              key={page}
              value={{
                arrived: shown.moved || page !== shown.page || parentArrived,
                direction,
                morph: shown.morph && page === shown.page,
              }}
            >
              <PageFrame
                leftAt={mounted.page === page ? mounted.leftAt : undefined}
              >
                {children}
              </PageFrame>
            </PageMotionContext.Provider>
          )}
        </AnimatePresence>
      </div>
    </HeroRegistryContext.Provider>
  );
}

/**
 * A page switch that moves on its own wherever it is drawn, as setup's own
 * does, rather than with a switch or step around it (`SetupRehearsal`).
 */
export function DetachedPageSwitch(
  props: Parameters<typeof SetupPageSwitch>[0],
) {
  return (
    <PresenceContext.Provider value={null}>
      <PageMotionContext.Provider value={null}>
        <SetupPageSwitch {...props} />
      </PageMotionContext.Provider>
    </PresenceContext.Provider>
  );
}

/**
 * One page, filling the switch so the page leaving and the one coming lie
 * over each other in one layer, with nothing between them to reflow. The
 * leaving one takes no clicks, and it goes once its body's slide ends. A
 * page that mounted after the page before began to leave (`leftAt`) waits
 * only for what is left of that slide before its own begins.
 */
function PageFrame({
  children,
  leftAt,
}: {
  children: ReactNode;
  leftAt?: number;
}) {
  const [isPresent, safeToRemove] = usePresence();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (leftAt === undefined) {
      return;
    }
    const wait = Math.max(0, EXIT_MS - (performance.now() - leftAt));
    ref.current?.style.setProperty("--page-in-delay", `${String(wait)}ms`);
  }, [leftAt]);
  useEffect(() => {
    if (isPresent) {
      return;
    }
    // A page with no body to slide (or a slide that never ran) still goes.
    const timer = window.setTimeout(safeToRemove, EXIT_MOST_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isPresent, safeToRemove]);
  return (
    <div
      className={cn(
        "absolute inset-0 flex flex-col",
        !isPresent && "pointer-events-none",
      )}
      inert={!isPresent}
      ref={ref}
      onAnimationEnd={(event) => {
        if (!isPresent && event.animationName.startsWith("setup-page-out")) {
          safeToRemove();
        }
      }}
    >
      {children}
    </div>
  );
}
