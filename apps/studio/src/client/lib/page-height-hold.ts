import {
  createContext,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";

/**
 * The frame a tab's page fills under the bars over it, for a bar that grows
 * in or folds away (`usePageHeldThroughFold`). None where a bar stands over
 * no page.
 */
export const PageFrameContext =
  createContext<RefObject<HTMLElement | null> | null>(null);

function heightOf(element: HTMLElement) {
  return Number.parseFloat(getComputedStyle(element).height);
}

/** The folds under way over each frame: what lays each one's bar out as its fold leaves it. */
const folds = new WeakMap<HTMLElement, Set<() => () => void>>();

/**
 * Holds the page in `frame` at one height through a bar's fold, as
 * `holdPageWidths` holds a page's width through a slide: the page takes the
 * height the fold leaves it at on the fold's first frame, against the
 * frame's bottom, so a bar growing in covers the room the page already
 * left and one folding away uncovers the page already laid out. `layOutEnd`
 * lays the bar out as the fold leaves it and returns what puts it back; the
 * height is read with the bar of every other fold under way over the frame
 * at its end as well. Returns what ends the fold's hold, the page let go
 * with the last one over it.
 */
function holdPageHeight(frame: HTMLElement, layOutEnd: () => () => void) {
  const page = frame.firstElementChild;
  if (!(page instanceof HTMLElement)) {
    return () => {};
  }
  const underWay = folds.get(frame) ?? new Set();
  folds.set(frame, underWay);
  underWay.add(layOutEnd);
  const putBack = [...underWay].map((each) => each());
  const end = heightOf(frame);
  for (const each of putBack.toReversed()) {
    each();
  }
  page.style.height = `${end}px`;
  page.style.flexShrink = "0";
  frame.style.overflow = "hidden";
  frame.style.display = "flex";
  frame.style.flexDirection = "column";
  frame.style.justifyContent = "flex-end";
  // A web page in it is cut to the frame as well (`useBrowserSlot`).
  frame.dataset.guestClip = "";
  return () => {
    if (!underWay.delete(layOutEnd) || underWay.size > 0) {
      return;
    }
    page.style.height = "";
    page.style.flexShrink = "";
    frame.style.overflow = "";
    frame.style.display = "";
    frame.style.flexDirection = "";
    frame.style.justifyContent = "";
    delete frame.dataset.guestClip;
  };
}

/**
 * For a bar over a page whose height animates between nothing and its own
 * as `isShown` changes: holds the page under it at one height through each
 * fold. Returns the bar's ref and what to call when a fold lands, either
 * way.
 */
export function usePageHeldThroughFold(isShown: boolean) {
  const frameRef = use(PageFrameContext);
  const barRef = useRef<HTMLDivElement>(null);
  const letGoRef = useRef<() => void>(undefined);
  const wasShownRef = useRef(isShown);
  useLayoutEffect(() => {
    if (wasShownRef.current === isShown) {
      return;
    }
    wasShownRef.current = isShown;
    const bar = barRef.current;
    const frame = frameRef?.current;
    if (!bar || !frame) {
      return;
    }
    // A fold turned back before it landed ends there.
    letGoRef.current?.();
    letGoRef.current = holdPageHeight(frame, () => {
      const { height } = bar.style;
      bar.style.height = isShown ? "auto" : "0px";
      return () => {
        bar.style.height = height;
      };
    });
  }, [frameRef, isShown]);
  const onFoldLanded = () => {
    letGoRef.current?.();
    letGoRef.current = undefined;
  };
  useEffect(
    () => () => {
      letGoRef.current?.();
    },
    [],
  );
  return { barRef, onFoldLanded };
}
