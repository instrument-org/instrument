import { coverWithWakeOnly } from "@/client/lib/wake-only-areas";
import { coveringOverlayCountAtom } from "@/client/atoms/guest-coverage";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { coverRoot, uncoverRoot } from "@/client/lib/page-pointer";
import { useStore } from "jotai";
import { useEffect, useLayoutEffect } from "react";

/**
 * Registers the caller as a full-window overlay for as long as it is mounted, so
 * a host showing a browser guest knows its page is covered (see
 * `useIsGuestCovered`).
 *
 * Called by the overlay components themselves rather than by each modal:
 * hanging it off the element that *is* the dim layer means a new dialog cannot
 * forget to, and the answer stops being a list of the modals someone
 * remembered.
 *
 * Mounted, not open: Radix keeps an overlay mounted through its close
 * animation, so the page is covered until the dim layer is actually gone.
 *
 * `className` is what the caller adds to the overlay's own. An overlay with any
 * is hidden for a while or on a lower layer (Quick Look's), and one inside a
 * tab covers that tab, so neither takes every press meant for the window.
 */
export function useCoversGuests(className: string | undefined) {
  const isInTab = usePortalContainer() !== undefined;
  const coversRoot = !className && !isInTab;
  const store = useStore();
  useEffect(() => {
    store.set(coveringOverlayCountAtom, (count) => count + 1);
    return () => {
      store.set(coveringOverlayCountAtom, (count) => count - 1);
    };
  }, [store]);
  // A click that brings the window forward presses nothing of the overlay's
  // either, nor closes it by landing beside it.
  useLayoutEffect(coverWithWakeOnly, []);
  // Before the dialog turns presses off for the body, in an effect of its own,
  // and until after it turns them back on.
  useLayoutEffect(() => {
    if (coversRoot) {
      coverRoot();
    }
  }, [coversRoot]);
  useEffect(() => (coversRoot ? uncoverRoot : undefined), [coversRoot]);
}
