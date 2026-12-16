import { zoomAtom } from "@/client/atoms/zoom";
import { useAtomValue } from "jotai";
import { type CSSProperties, type ReactNode, useLayoutEffect } from "react";

/** A window under this many layout px tall is short, which the `short:` variant styles for. */
const SHORT_WINDOW_HEIGHT = 700;

/**
 * Wraps a window's UI in the shared {@link zoomAtom}, applied as CSS `zoom`.
 * Both renderer roots use this, through {@link WindowZoomRoot}: the app
 * window's and the single router's outside it.
 *
 * `zoom` rescales the box, so the viewport sizing is divided by the same factor
 * to keep the root covering the real viewport. It does not wire up the menu zoom
 * commands or persistence; {@link WindowZoomRoot} owns that. Ctrl+wheel and trackpad-pinch need
 * no handling here: Electron pins the page-scale limits to 1 (see
 * `default_minimum/maximum_page_scale_factor`), so those gestures don't natively
 * zoom the shell.
 *
 * It also marks the document while the window is short (`data-short-window`,
 * the `short:` variant), by the window's height in layout px, which a media
 * query cannot read: a query sees the viewport and never the zoom. On the
 * document rather than this root, so a dialog portalled out of it follows.
 */
export function ZoomRoot({ children }: { children: ReactNode }) {
  const zoom = useAtomValue(zoomAtom);
  useLayoutEffect(() => {
    const mark = () => {
      document.documentElement.toggleAttribute(
        "data-short-window",
        window.innerHeight / zoom < SHORT_WINDOW_HEIGHT,
      );
    };
    mark();
    window.addEventListener("resize", mark);
    return () => {
      window.removeEventListener("resize", mark);
    };
  }, [zoom]);

  return (
    <div
      className="relative overflow-hidden"
      style={
        {
          "--app-zoom": zoom,
          height: "calc(100vh / var(--app-zoom))",
          width: "calc(100vw / var(--app-zoom))",
          zoom: "var(--app-zoom)",
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
}
