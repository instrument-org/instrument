import { useAppZoomStyle } from "@/client/hooks/use-app-zoom";
import { hasDrawnPage, subscribeDrawnPages } from "@/client/lib/browser-pool";
import { cssZoomOf } from "@/client/lib/middle-truncate";
import { cn } from "@/client/lib/utils";
import { type WindowTab } from "@/shared/window/window-tab";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { tabShows, useTabPictures } from "./hover-pictures";
import { OverPage } from "./over-page";

/** The longest a page's picture stands in for it. */
const LONGEST_MS = 3000;
/** How long the picture takes to fade, which its transition is timed to. */
const FADE_MS = 180;

/** `up` while the page is waited for, `leaving` as the picture fades. */
type Stage = "gone" | "leaving" | "up";

/**
 * The picture that fills the wait while a tab's page loads again in a new
 * guest (after the page was unloaded, a launch, or a crash): the one kept for
 * hovering the tab, where there is one of the address it is at. It fades once
 * the page has drawn, or after `LONGEST_MS`, and goes at once when a notice
 * takes the page's place or the tab goes to another address. Undefined with
 * nothing to show.
 */
export function useReturningPage({
  guestUrl,
  hasNotice,
  isUp,
  tab,
  targetId,
}: {
  /** Where the guest is; null until it is at a page. */
  guestUrl: null | string;
  /** Whether something of the panel's own is up in place of the page or over it. */
  hasNotice: boolean;
  /** Whether the page's tab is on screen. */
  isUp: boolean;
  tab: undefined | WindowTab;
  targetId: BrowserTargetId;
}): undefined | { isLeaving: boolean; url: string } {
  const url = useTabPictures(tab ? [tab] : []).get(tab?.id ?? "");
  const isDrawn = useSyncExternalStore(subscribeDrawnPages, () =>
    hasDrawnPage(targetId),
  );
  const isElsewhere =
    guestUrl !== null && tab !== undefined && guestUrl !== tabShows(tab);
  const canShow = isUp && !hasNotice && !isElsewhere;
  const isAwaited = canShow && !isDrawn;
  const [stage, setStage] = useState<Stage>(isAwaited ? "up" : "gone");
  const [wasAwaited, setWasAwaited] = useState(isAwaited);
  if (wasAwaited !== isAwaited) {
    setWasAwaited(isAwaited);
    setStage(isAwaited ? "up" : stage === "up" ? "leaving" : stage);
  }
  useEffect(() => {
    if (stage === "gone") {
      return;
    }
    const timer = setTimeout(
      () => {
        setStage(stage === "up" ? "leaving" : "gone");
      },
      stage === "up" ? LONGEST_MS : FADE_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [stage]);
  return url === undefined || !canShow || stage === "gone"
    ? undefined
    : { isLeaving: stage === "leaving", url };
}

/** How far a side's own box reaches past the page's in it, in layout px: over it, the tab's address row. */
type Reach = Record<"bottom" | "left" | "right" | "top", number>;

/**
 * A page's picture over the page, which is up in the side of a tab group:
 * softened so it is never taken for the page, taking no input and saying
 * nothing to assistive technology. It is drawn in the slot, where it shows
 * until the guest comes into sight with its page, and over the guest
 * (`OverPage`), where it shows until that page draws. The hover pictures wait
 * while it is up (`data-returning-page`), so none is taken of it.
 */
export function ReturningPagePicture({
  isLeaving,
  targetId,
  url,
}: {
  isLeaving: boolean;
  targetId: BrowserTargetId;
  url: string;
}) {
  const zoomStyle = useAppZoomStyle();
  const slot = useRef<HTMLDivElement>(null);
  const [reach, setReach] = useState<Reach>();
  // The picture is of the whole side, its address row and any banner
  // included, so it is put where the side is and cut to the page.
  useLayoutEffect(() => {
    const page = slot.current;
    if (!page) {
      return;
    }
    const measure = () => {
      // Looked up at each measure, since the panel around it is moved from
      // one side to another without being drawn again.
      const side = page.closest("[data-side-page]");
      if (!side) {
        return;
      }
      const inner = page.getBoundingClientRect();
      const outer = side.getBoundingClientRect();
      const zoom = cssZoomOf(page);
      setReach({
        bottom: (outer.bottom - inner.bottom) / zoom,
        left: (inner.left - outer.left) / zoom,
        right: (outer.right - inner.right) / zoom,
        top: (inner.top - outer.top) / zoom,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => {
      observer.disconnect();
    };
  }, []);
  const look = cn(
    "pointer-events-none absolute inset-0 overflow-hidden bg-card transition-opacity duration-[180ms] ease-out motion-reduce:transition-none",
    isLeaving && "opacity-0",
  );
  const picture = reach && (
    <div
      className="absolute"
      style={{
        bottom: -reach.bottom,
        left: -reach.left,
        right: -reach.right,
        top: -reach.top,
      }}
    >
      <img
        alt=""
        className="size-full scale-[1.02] object-cover object-top-left opacity-75 blur-[3px]"
        // Drawn with its box rather than a frame after it.
        decoding="sync"
        draggable={false}
        src={url}
      />
    </div>
  );
  return (
    <>
      <div aria-hidden className={look} data-returning-page="" ref={slot}>
        {picture}
      </div>
      <OverPage target={targetId} waitsForPage>
        <div
          aria-hidden
          // Under the agent's glow and chip there.
          className={cn(look, "-z-1 rounded-[inherit]")}
          data-returning-page=""
          // `OverPage` stands outside the window's zoomed root.
          style={zoomStyle}
        >
          {picture}
        </div>
      </OverPage>
    </>
  );
}
