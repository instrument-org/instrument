import {
  overPageOf,
  subscribeAttachedTargets,
} from "@/client/lib/browser-pool";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { type ReactNode, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

/**
 * Draws `children` over a target's page, in the guest's own container
 * (`overPageOf`), filling the page's box. Anything meant to be seen over a
 * page goes through here, never beside the slot with a `z-index`. Until the
 * guest is ready, and for a popup, `children` render where this stands,
 * since main draws a popup's page and lays its own copy over it.
 */
export function OverPage({
  children,
  target,
  waitsForPage = false,
}: {
  children: ReactNode;
  target: BrowserTargetId;
  /** Draws nothing until the guest is ready, for a page drawn inside a screen, where `children` in place would cover the whole screen. */
  waitsForPage?: boolean;
}) {
  const host = useSyncExternalStore(subscribeAttachedTargets, () =>
    overPageOf(target),
  );
  return host ? createPortal(children, host) : waitsForPage ? null : children;
}
