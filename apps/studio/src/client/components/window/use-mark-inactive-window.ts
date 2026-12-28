import { isMacOS } from "@/client/lib/utils";
import { measureWakeOnlyAreas } from "@/client/lib/wake-only-areas";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect } from "react";

/**
 * Marks the page while another window has the keyboard, which fades the
 * window's controls (`[data-window-inactive]` in globals.css). On macOS a
 * click into a chat or a dialog then only brings the window forward
 * (`wake-only-areas.ts`), so `data-clicks-only-wake` turns the main buttons
 * gray, as macOS does a dialog's.
 */
export function useMarkInactiveWindow() {
  const { data: windowState } = useQuery(
    rpcClient.utils.live.windowState.experimental_liveOptions(),
  );
  const isInactive = windowState?.focused === false;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-window-inactive", isInactive);
    root.toggleAttribute("data-clicks-only-wake", isInactive && isMacOS());
    if (isInactive) {
      measureWakeOnlyAreas();
    }
    return () => {
      root.removeAttribute("data-window-inactive");
      root.removeAttribute("data-clicks-only-wake");
    };
  }, [isInactive]);
}
