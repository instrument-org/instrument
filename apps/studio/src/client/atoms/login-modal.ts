import type { AfterSignInPage } from "@/client/lib/connect-answers";
import type { MediaKind } from "@/client/lib/media-kind";
import type { ConnectResult } from "@/client/hooks/use-connect-flow";
import type { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";

import { studioModalAtom } from "@/client/atoms/studio-modal";
import { getDefaultStore } from "jotai";

export interface LoginModalProps {
  // A Google sign-in that already went through where the person started it
  // (Settings › Account), and the page its account needs next: the dialog
  // opens on that page.
  after?: { next: AfterSignInPage; result: ConnectResult };
  // Opened to get a stopped chat going again: the sheet's model step starts on
  // the new provider's model rather than on the default, which may be the one
  // that stopped.
  forStoppedChat?: boolean;
  // The plain Instrument log-in page, for callers that mean signing in to
  // Instrument itself. Otherwise the Add a provider sheet opens, with
  // Instrument's free trial in it while signed out.
  instrumentOnly?: boolean;
  // The Add a provider sheet with only the providers that make images, or
  // videos, for Settings › Image model and Video model: it ends on the model
  // that makes them rather than on the main model step.
  makes?: MediaKind;
  // Back in the Add a provider sheet's footer, to what opened it.
  onBack?: () => void;
  // Why it opened: `dictation` is a press of the mic while signed out, and
  // `search` a web search that needs an account. Either comes with a free
  // account, so the sign-in ends there, with no plan to choose.
  reason?: "dictation" | "search";
}

type OnLoginCompleted = (picked?: AIGatewayModelURI.Type) => void;

interface LoginModalState {
  // Each opening's own, so one that replaces another starts from its first page.
  id: number;
  // Called when the user finishes the flow (logs in / adds a provider), not on
  // dismiss. `picked` is the default model chosen in the sheet, absent when
  // that step was skipped or never shown.
  onCompleted?: OnLoginCompleted;
  props?: LoginModalProps;
}

/**
 * Drives the app-wide login / add-provider modal. `<LoginModal />` at the
 * window root reads it; `openLogin` sets it. Opening it replaces any other
 * studio modal (e.g. settings, whose account/provider sections trigger it).
 */
export const loginModalAtom = studioModalAtom<LoginModalState>();

let opened = 0;

/** Whether the opening `state`, if it is still the one open, is for a stopped chat. */
export function isLoginForStoppedChat(state: unknown) {
  const open = getDefaultStore().get(loginModalAtom);
  return open !== null && open === state && open.props?.forStoppedChat === true;
}

/** Finishes the opening `state`, if it is still the one open. */
export function completeLogin(state: unknown) {
  const store = getDefaultStore();
  const open = store.get(loginModalAtom);
  if (open !== null && open === state) {
    store.set(loginModalAtom, null);
    open.onCompleted?.();
  }
}

export function openLogin(
  props?: LoginModalProps,
  onCompleted?: OnLoginCompleted,
) {
  opened += 1;
  getDefaultStore().set(loginModalAtom, { id: opened, onCompleted, props });
}
