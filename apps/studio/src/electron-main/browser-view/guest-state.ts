import type { WebContents } from "electron";

import {
  GUEST_STATE_CHANNEL,
  type GuestState,
  type GuestStateMessage,
} from "@/shared/guest-state";
import { type BrowserTargetId } from "@instrument-org/workspace/electron";

/**
 * The guest events after which its state may read differently: every event
 * of Electron's that the window's handle on a guest hands out and a listener
 * reads the guest's state on, and a frame's own navigation, which can add a
 * step to the history.
 */
const STATE_EVENTS = [
  "did-fail-load",
  "did-frame-navigate",
  "did-navigate",
  "did-navigate-in-page",
  "did-start-loading",
  "did-start-navigation",
  "did-stop-loading",
  "dom-ready",
  "page-favicon-updated",
  "page-title-updated",
] as const;

/** How each followed guest's state is sent. */
const publishers = new WeakMap<WebContents, () => void>();

/**
 * Where an address is, for a guest whose page's file moved under it, until
 * the guest loads something from where it is.
 */
const moves = new WeakMap<WebContents, (url: string) => string>();

/** `url` as a guest's window is told it: where its file is, when that moved. */
export function movedGuestUrl(guest: WebContents, url: string): string {
  return moves.get(guest)?.(url) ?? url;
}

/**
 * Notes that the file a guest's page is on moved, `moved` putting its address
 * where it is, on top of any move before it. The window is told the page is
 * there at once, so its tab stands at the file wherever the guest itself is.
 * Answers whether it is the first move noted since the guest last loaded.
 */
export function noteGuestMoved(
  guest: WebContents,
  moved: (url: string) => string,
): boolean {
  const before = moves.get(guest);
  moves.set(guest, before ? (url) => moved(before(url)) : moved);
  publishGuestState(guest);
  return before === undefined;
}

/** Drops what `noteGuestMoved` noted, once the guest loaded from elsewhere. */
export function forgetGuestMoved(guest: WebContents): void {
  moves.delete(guest);
}

function guestState(guest: WebContents): GuestState {
  return {
    canGoBack: guest.navigationHistory.canGoBack(),
    canGoForward: guest.navigationHistory.canGoForward(),
    loading: guest.isLoading(),
    title: guest.getTitle(),
    url: movedGuestUrl(guest, guest.getURL()),
    zoom: guest.getZoomFactor(),
  };
}

const isSame = (a: GuestState, b: GuestState) =>
  a.canGoBack === b.canGoBack &&
  a.canGoForward === b.canGoForward &&
  a.loading === b.loading &&
  a.title === b.title &&
  a.url === b.url &&
  a.zoom === b.zoom;

/**
 * Keeps the window a `<webview>` guest is in told of the guest's state
 * (`GuestState`), so the window reads the page's address, title, steps, load
 * and zoom from what it was last told rather than asking main, which blocks
 * it for as long as main is busy.
 *
 * The state goes to the window the way Electron sends it the guest's events
 * (`webContents.send`, on the pipe `_sendInternal` uses), so the two arrive
 * in the order sent. Electron forwards an event from a listener it adds as
 * the guest is made; the state is sent from a listener put ahead of that
 * one, so a listener in the window that reads the guest on an event reads
 * what main read as the event fired. A listener here that changes the
 * guest's state on an event (its zoom, its history) is put ahead of these in
 * turn, with `prependListener` after this is called, so the change is in the
 * state the window has as it hears the event; a change made at any other
 * time is followed by `publishGuestState`. The state is read once more after
 * each event's other listeners, for a change one of them made unannounced,
 * which the window then hears after the event.
 *
 * A page that is no `<webview>`'s guest (a popup's, which has `PopupState`)
 * is not followed.
 */
export function followGuestState(
  targetId: BrowserTargetId,
  guest: WebContents,
): void {
  // Absent for a page that is no `<webview>`'s guest, whatever its type says.
  const host = guest.hostWebContents as undefined | WebContents;
  if (!host) {
    return;
  }
  const { id } = guest;
  const send = (state: GuestState | null) => {
    if (!host.isDestroyed()) {
      host.send(GUEST_STATE_CHANNEL, {
        state,
        targetId,
        webContentsId: id,
      } satisfies GuestStateMessage);
    }
  };
  let sent: GuestState | undefined;
  const publish = () => {
    if (guest.isDestroyed()) {
      return;
    }
    const state = guestState(guest);
    if (sent === undefined || !isSame(sent, state)) {
      sent = state;
      send(state);
    }
  };
  publishers.set(guest, publish);
  const publishAroundEvent = () => {
    publish();
    // Once every listener for the event has run.
    queueMicrotask(publish);
  };
  for (const event of STATE_EVENTS) {
    guest.prependListener(event, publishAroundEvent);
  }
  guest.once("destroyed", () => {
    send(null);
  });
  publish();
}

/**
 * Tells a followed guest's window its state now, after a change no event of
 * the guest's follows: its zoom set, its history cleared or pruned.
 */
export function publishGuestState(guest: WebContents): void {
  publishers.get(guest)?.();
}
