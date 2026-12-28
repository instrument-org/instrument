import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect } from "react";

/**
 * Marks the page while another window has the keyboard, which fades the
 * window's controls (`[data-window-inactive]` in globals.css).
 */
export function useMarkInactiveWindow() {
  const { data: windowState } = useQuery(
    rpcClient.utils.live.windowState.experimental_liveOptions(),
  );
  const isInactive = windowState?.focused === false;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-window-inactive", isInactive);
    return () => {
      root.removeAttribute("data-window-inactive");
    };
  }, [isInactive]);
}
