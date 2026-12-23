import * as React from "react";

/**
 * How long a picture's place has to stay on screen, while a scroll is under
 * way, before it asks for the picture. A picture asked for is drawn whether
 * or not anyone is still there to see it (main never hears an image's
 * request cancelled), so a row a scroll only passes over asks for nothing. A
 * place that comes on screen with no scroll under way (a folder opening, a
 * window growing) asks at once.
 */
const ASK_AFTER_MS = 200;

/** Every picture asked for this session, which is on hand or on its way. */
const asked = new Set<string>();

/** When anything in the window last scrolled. */
let scrolledAt = Number.NEGATIVE_INFINITY;
if (typeof document !== "undefined") {
  document.addEventListener(
    "scroll",
    () => {
      scrolledAt = performance.now();
    },
    { capture: true, passive: true },
  );
}

/** Where a picture's place is: off screen, on it while a scroll is under way, or on it at rest. */
type Seen = "off" | "passing" | "resting";

/**
 * The `src` for a file's picture, which every thumbnail asks through: `url`
 * as soon as the element `ref` is put on is on screen with no scroll under
 * way, once it has stayed on screen for {@link ASK_AFTER_MS} during one, or
 * at once for a picture already asked for this session; undefined until
 * then.
 */
export function useSeenSrc(url: null | string | undefined): {
  ref: (element: Element | null) => void;
  src: string | undefined;
} {
  const [element, setElement] = React.useState<Element | null>(null);
  const [seen, setSeen] = React.useState<Seen>("off");
  const [settled, setSettled] = React.useState<null | string>(null);
  React.useEffect(() => {
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      // A busy window hears of several changes at once, the newest last.
      setSeen(
        !entries.at(-1)?.isIntersecting
          ? "off"
          : performance.now() - scrolledAt < ASK_AFTER_MS
            ? "passing"
            : "resting",
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  const src =
    url && (seen === "resting" || settled === url || asked.has(url))
      ? url
      : undefined;
  React.useEffect(() => {
    if (src) asked.add(src);
  }, [src]);
  React.useEffect(() => {
    if (!url || seen !== "passing" || src === url) return;
    const timer = window.setTimeout(() => {
      asked.add(url);
      setSettled(url);
    }, ASK_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [seen, src, url]);
  return { ref: setElement, src };
}
