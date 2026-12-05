import type { BrowserTargetId } from "@instrument-org/workspace/client";

/**
 * What a window keeps of a guest in one of its `<webview>`s, as main read it
 * from the guest's web contents, so the window answers from it without
 * asking main: each field is what the element's own method answers (`getURL`,
 * `getTitle`, `canGoBack`, `canGoForward`, `isLoading`, `getZoomFactor`).
 */
export interface GuestState {
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  title: string;
  url: string;
  zoom: number;
}

/**
 * Main telling a guest's window what the guest's state is now, or with no
 * state that the guest is gone. Sent to the window as the guest's own events
 * are, so one sent before an event is heard before it.
 */
export const GUEST_STATE_CHANNEL = "browser:guest-state";

export interface GuestStateMessage {
  state: GuestState | null;
  targetId: BrowserTargetId;
  webContentsId: number;
}
