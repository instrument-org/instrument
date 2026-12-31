import { pageZoom } from "@/client/lib/page-zoom";
import { setPaintHost, showOverSlot } from "@/client/lib/browser-pool";
import {
  slotTakesPointer,
  subscribePagePointer,
} from "@/client/lib/page-pointer";
import { rpcClient } from "@/client/rpc/client";
import { autoUpdate } from "@floating-ui/dom";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { useLayoutEffect, useRef, useState } from "react";

interface DeviceEmulation {
  height: number;
  scale: number;
  width: number;
}

/** A box in the page's px. */
type ClipBox = Record<"height" | "width" | "x" | "y", number>;

/** A box of the page's in the window's px, which the pool places pages in. */
function inWindow({ height, width, x, y }: ClipBox, zoom: number): ClipBox {
  return {
    height: height * zoom,
    width: width * zoom,
    x: x * zoom,
    y: y * zoom,
  };
}

/**
 * What of a slot shows, where it is inside a scroller that moves it
 * sideways: the guest is seen only through the scroller (`data-guest-clip`),
 * and through every such box around it at once, since a frame holding the
 * page's height stands inside the one holding its width. Undefined where no
 * such box is around the slot.
 */
export function guestClipOf(slot: Element): ClipBox | undefined {
  let seen: ClipBox | undefined;
  for (
    let around = slot.closest<HTMLElement>("[data-guest-clip]");
    around;
    around =
      around.parentElement?.closest<HTMLElement>("[data-guest-clip]") ?? null
  ) {
    const box = around.getBoundingClientRect();
    const x = Math.max(box.x, seen?.x ?? box.x);
    const y = Math.max(box.y, seen?.y ?? box.y);
    const right = Math.min(box.right, seen ? seen.x + seen.width : box.right);
    const bottom = Math.min(
      box.bottom,
      seen ? seen.y + seen.height : box.bottom,
    );
    seen = {
      height: Math.max(bottom - y, 0),
      width: Math.max(right - x, 0),
      x,
      y,
    };
  }
  return seen;
}

/** Each slot showing its page: measured wherever it is now, or followed afresh from there. */
const shownSlots = new Set<{ follow: () => void; measure: () => void }>();

/** Places every page over its slot where that has moved since it was last placed. */
export function measureSlots() {
  for (const { measure } of shownSlots) {
    measure();
  }
}

/** Places every page over its slot now, after a slot jumped where the observers it follows may miss it. */
export function placeSlotsAgain() {
  for (const { follow } of shownSlots) {
    follow();
  }
}

/**
 * Places every page over its slot on each frame of an animation that moves
 * the slots. The observers a slot follows hear of a move a frame after it,
 * which leaves a page trailing a card that glides.
 */
export function followSlotsThrough(animation: Animation) {
  let frame = 0;
  const follow = () => {
    frame = requestAnimationFrame(follow);
    measureSlots();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    measureSlots();
  };
  animation.addEventListener("finish", stop, { once: true });
  animation.addEventListener("cancel", stop, { once: true });
  frame = requestAnimationFrame(follow);
}

/**
 * Measures a host slot and drives the pooled guest to paint over it while the
 * panel's task page is on screen (parking it in paint-host otherwise, or while
 * a load error covers the slot). Returns the ref to attach to the slot element.
 * See browser-pool for the show/park ownership model.
 */
export function useBrowserSlot({
  active,
  emulatedDeviceHeight,
  emulatedDeviceWidth,
  hasLoadError,
  isVisible,
  layer,
  layoutWidth,
  relayoutKey,
  targetId,
}: {
  active: boolean;
  // Device size to emulate (see emulated-devices.ts presets), or
  // null/undefined for the panel's natural size. Passed as separate
  // primitives rather than an object so a new object identity per render
  // doesn't force this effect to re-run. Applied via CDP
  // (rpcClient.browser.setEmulatedDevice), not by resizing the guest -- see
  // device-emulation.ts.
  emulatedDeviceHeight?: null | number;
  emulatedDeviceWidth?: null | number;
  hasLoadError: boolean;
  isVisible: boolean;
  // The window layer the shown guest stands on; see showOverSlot. For a host
  // that floats over the page and would otherwise cover its own guest.
  layer?: number;
  // The width an agent's page lays out at while the slot is narrower, zoomed
  // out to fit (see showOverSlot).
  layoutWidth?: number;
  // Something that changes whenever the host moves without resizing (a
  // floating window taking a neighbor's place along a row): a move changes
  // nothing the resize observer can see, so the slot is measured again
  // whenever this does.
  relayoutKey?: string;
  targetId: BrowserTargetId;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  // Identity for this panel's claim on the guest's visibility, so the pool can
  // reject a park from a different panel showing the same target (see pool).
  const [slotOwner] = useState(() => Symbol("browser-panel-slot"));
  // Measures the slot again and follows it afresh, while it shows its page.
  const placeAgainRef = useRef<() => void>(undefined);

  // Show the guest over the slot only while the task page is on screen; park it
  // in paint-host otherwise. A backgrounded task page stays mounted (hidden via
  // CSS), so the guest's own DOM visibility can't tell us we've been
  // backgrounded -- the caller's signal is authoritative.
  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (!slot || !active) {
      return;
    }

    // Reconciles the guest's device emulation to `device` (null clears it).
    // The first sync of each show always sends, so a stale/pre-fix session's
    // leftover override still clears even if this hook's own desired state
    // (null) hasn't changed. Later ones send only a change: a slot that moves
    // is measured every frame, and each send is a CDP command to the guest.
    let sent: string | undefined;
    const syncEmulation = (device: DeviceEmulation | null) => {
      const next = JSON.stringify(device);
      if (next === sent) {
        return;
      }
      sent = next;
      // Best-effort; a transient RPC failure just leaves the guest at its
      // last-applied state until the next sync.
      void safe(rpcClient.browser.setEmulatedDevice.call({ device, targetId }));
    };

    // On a load error, park the guest so its blank error page doesn't cover our
    // own error state rendered in the slot.
    if (!isVisible || hasLoadError) {
      setPaintHost(targetId, slotOwner);
      syncEmulation(null);
      return;
    }

    // Where the guest was last put, so a measure that finds the slot where
    // it was tells main nothing.
    let placed = "";
    let takesPointer = true;
    const measure = () => {
      const zoom = pageZoom();
      const bounds = inWindow(slot.getBoundingClientRect(), zoom);
      // Looked up at each measure, since the panel around the slot is moved
      // from one host to another without being drawn again.
      const seen = guestClipOf(slot);
      if (bounds.width > 0 && bounds.height > 0) {
        const device =
          emulatedDeviceWidth && emulatedDeviceHeight
            ? {
                height: emulatedDeviceHeight,
                scale: Math.min(
                  bounds.width / emulatedDeviceWidth,
                  bounds.height / emulatedDeviceHeight,
                  1,
                ),
                width: emulatedDeviceWidth,
              }
            : null;
        const style = getComputedStyle(slot);
        // A frame around the slot says how round its bottom corners are
        // through `--guest-bottom-radius`; unsaid, the pool's own default.
        const radius =
          style.getPropertyValue("--guest-bottom-radius").trim() || undefined;
        takesPointer = slotTakesPointer(slot);
        const place = JSON.stringify([
          zoom,
          bounds,
          seen,
          device,
          radius,
          takesPointer,
        ]);
        if (place === placed) {
          return;
        }
        placed = place;
        showOverSlot(
          targetId,
          bounds,
          slotOwner,
          device
            ? {
                height: device.height * device.scale,
                width: device.width * device.scale,
              }
            : null,
          layer,
          radius,
          seen && inWindow(seen, zoom),
          layoutWidth,
          takesPointer,
        );
        syncEmulation(device);
      } else {
        placed = "";
        setPaintHost(targetId, slotOwner);
        syncEmulation(null);
      }
    };

    // The guest follows the slot wherever it goes, measured again whenever
    // the slot moves in the window, not only when it resizes: a tab moved
    // to the other side of its group, the sides swapping, the sidebar or
    // the gutter moving, a panel sliding in, the window resizing. A move is
    // seen without watching every frame, by an intersection observer whose
    // root is cut to the slot's own rect, so a change of place changes how
    // much of the slot it sees. That misses a slot a scroller cuts, which a
    // scroll moves without changing how much of it shows, so a scroll of
    // any box around the slot is caught as it reaches the document, which
    // holds for whichever host the slot is in by then. The slot's own
    // resizes are watched here: the follower watching them for a slot
    // standing in as the floating element too would observe it afresh
    // every frame. The follower takes the slot's rect as it starts and
    // watches nothing while the slot has no size (a slot first measured in
    // a hidden holder, or taken off the page for a moment), so it starts
    // again whenever the slot comes back with a size.
    let stopFollowing = () => {};
    let hasSize = false;
    const follow = () => {
      stopFollowing();
      stopFollowing = autoUpdate(slot, slot, measure, {
        ancestorScroll: false,
        elementResize: false,
      });
    };
    const sizeOf = () => {
      const { height, width } = slot.getBoundingClientRect();
      return width > 0 && height > 0;
    };
    const observer = new ResizeObserver(() => {
      const wasSized = hasSize;
      hasSize = sizeOf();
      if (hasSize && !wasSized) {
        follow();
      } else {
        measure();
      }
    });
    observer.observe(slot);
    hasSize = sizeOf();
    follow();
    const shown = { follow, measure };
    shownSlots.add(shown);
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(slot)) {
        measure();
      }
    };
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    // The guest follows a hold or a modal layer turning presses off or on
    // for the slot (see showOverSlot), so the slot is measured again as one
    // goes on or off: measured only as it moves, a slot measured during a
    // hold would keep the guest off presses after it.
    const stopWatchingPointer = subscribePagePointer(() => {
      if (slotTakesPointer(slot) !== takesPointer) {
        measure();
      }
    });
    placeAgainRef.current = () => {
      placed = "";
      follow();
    };
    return () => {
      placeAgainRef.current = undefined;
      observer.disconnect();
      shownSlots.delete(shown);
      stopWatchingPointer();
      stopFollowing();
      document.removeEventListener("scroll", onScroll, { capture: true });
      setPaintHost(targetId, slotOwner);
      syncEmulation(null);
    };
  }, [
    active,
    isVisible,
    hasLoadError,
    layer,
    layoutWidth,
    slotOwner,
    targetId,
    emulatedDeviceWidth,
    emulatedDeviceHeight,
  ]);

  // A move the observers cannot see places the page again over its slot
  // and keeps the slot's claim on it: a key that changes every frame of a
  // slide (the row's width) would otherwise park and show the page each frame.
  const placedFor = useRef(relayoutKey);
  useLayoutEffect(() => {
    if (placedFor.current === relayoutKey) {
      return;
    }
    placedFor.current = relayoutKey;
    placeAgainRef.current?.();
  }, [relayoutKey]);

  return slotRef;
}
