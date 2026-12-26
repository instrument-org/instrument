import { usePageZoom } from "@/client/lib/page-zoom";
import { type CSSProperties, type ReactNode, useLayoutEffect } from "react";

/** A window under this many px of its page tall is short, which the `short:` variant styles for. */
const SHORT_WINDOW_HEIGHT = 700;

/**
 * The box a window's UI fills it with. It says the page's zoom as
 * `--app-zoom`, for a length that has to keep its size on screen: what clears
 * something the system draws over the page is that length over the zoom.
 *
 * It also marks the document while the window is short (`data-short-window`,
 * the `short:` variant). On the document rather than this root, so a dialog
 * portalled out of it follows.
 */
export function ZoomRoot({ children }: { children: ReactNode }) {
  const zoom = usePageZoom();
  useLayoutEffect(() => {
    const mark = () => {
      document.documentElement.toggleAttribute(
        "data-short-window",
        window.innerHeight < SHORT_WINDOW_HEIGHT,
      );
    };
    mark();
    window.addEventListener("resize", mark);
    return () => {
      window.removeEventListener("resize", mark);
    };
  }, []);

  return (
    <div
      className="relative h-screen w-screen overflow-hidden"
      style={{ "--app-zoom": zoom } as CSSProperties}
    >
      {children}
    </div>
  );
}
