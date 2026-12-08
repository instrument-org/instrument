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

/**
 * Holds the page in `frame` at one height through a bar's fold, as
 * `holdPageWidths` holds a page's width through a slide: the page takes the
 * height the fold leaves it at on the fold's first frame, against the
 * frame's bottom, so a bar growing in covers the room the page already
 * left and one folding away uncovers the page already laid out. `layOutEnd`
 * lays the bar out as the fold leaves it and returns what puts it back.
 * Returns what lets the page go.
 */
function holdPageHeight(frame: HTMLElement, layOutEnd: () => () => void) {
  const page = frame.firstElementChild;
  if (!(page instanceof HTMLElement)) {
    return () => {};
  }
  const putBack = layOutEnd();
  const end = heightOf(frame);
  putBack();
  page.style.height = `${end}px`;
  page.style.flexShrink = "0";
  frame.style.overflow = "hidden";
  frame.style.display = "flex";
  frame.style.flexDirection = "column";
  frame.style.justifyContent = "flex-end";
  // A web page in it is cut to the frame as well (`useBrowserSlot`).
  frame.dataset.guestClip = "";
  return () => {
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
