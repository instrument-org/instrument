import { usePageZoom } from "@/client/lib/page-zoom";
import { type CSSProperties, type ReactNode } from "react";

/**
 * The box a window's UI fills it with. It says the page's zoom as
 * `--app-zoom`, for a length that has to keep its size on screen: what clears
 * something the system draws over the page is that length over the zoom.
 */
export function ZoomRoot({ children }: { children: ReactNode }) {
  const zoom = usePageZoom();
  return (
    <div
      className="relative h-screen w-screen overflow-hidden"
      style={{ "--app-zoom": zoom } as CSSProperties}
    >
      {children}
    </div>
  );
}
