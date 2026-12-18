import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { useRef } from "react";

/** How far a press moves, in CSS px, before it is a drag of the window and no longer a click. */
const DRAG_THRESHOLD = 4;

/**
 * For a button in a band that moves the window: on a Mac a press on it that
 * moves moves the window, as the band around it does, and a press that stays
 * put is a click. Spread `onPointerDown` and `onPointerMove` on the button,
 * and have its click do nothing when `endedInDrag(event)` is true. `isOn` is false
 * on other systems, where the button is a plain button.
 */
export function useWindowDragPress() {
  // Where the press started, until it moves far enough to drag the window;
  // `dragged` then keeps the click it ends in from acting.
  const pressRef = useRef<{ dragged: boolean; x: number; y: number } | null>(
    null,
  );
  return {
    /**
     * Whether the press this click ends moved the window. A click from the
     * keyboard (`detail` 0) never did, whatever an earlier press left behind.
     */
    endedInDrag: (event: React.MouseEvent) => {
      const dragged = event.detail > 0 && (pressRef.current?.dragged ?? false);
      pressRef.current = null;
      return dragged;
    },
    isOn: isMacOS(),
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      pressRef.current =
        isMacOS() && event.button === 0
          ? { dragged: false, x: event.clientX, y: event.clientY }
          : null;
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const press = pressRef.current;
      if (
        !press ||
        press.dragged ||
        (event.buttons & 1) === 0 ||
        Math.hypot(event.clientX - press.x, event.clientY - press.y) <
          DRAG_THRESHOLD
      ) {
        return;
      }
      press.dragged = true;
      void safe(rpcClient.utils.startWindowDrag.call());
    },
  };
}
