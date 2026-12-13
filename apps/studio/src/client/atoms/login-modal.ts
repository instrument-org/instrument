import type { AfterSignInPage } from "@/client/components/studio-modals/instrument-log-in";
import type { ConnectResult } from "@/client/hooks/use-connect-flow";

import { studioModalAtom } from "@/client/atoms/studio-modal";
import { getDefaultStore } from "jotai";

export interface LoginModalProps {
  // A Google sign-in that already went through where the person started it
  // (Settings › Account), and the page its account needs next: the dialog
  // opens on that page.
  after?: { next: AfterSignInPage; result: ConnectResult };
  // The plain Instrument log-in page, for callers that mean signing in to
  // Instrument itself. Otherwise the Add a provider sheet opens, with
  // Instrument's free trial in it while signed out.
  instrumentOnly?: boolean;
  // Back in the Add a provider sheet's footer, to what opened it.
  onBack?: () => void;
  // Why it opened: `dictation` is a press of the mic while signed out.
  reason?: "dictation";
}

interface LoginModalState {
  // Called when the user finishes the flow (logs in / adds a provider), not on
  // dismiss.
  onCompleted?: () => void;
  props?: LoginModalProps;
}

/**
 * Drives the app-wide login / add-provider modal. `<LoginModal />` at the
 * window root reads it; `openLogin` sets it. Opening it replaces any other
 * studio modal (e.g. settings, whose account/provider sections trigger it).
 */
export const loginModalAtom = studioModalAtom<LoginModalState>();

export function openLogin(props?: LoginModalProps, onCompleted?: () => void) {
  getDefaultStore().set(loginModalAtom, { onCompleted, props });
}
