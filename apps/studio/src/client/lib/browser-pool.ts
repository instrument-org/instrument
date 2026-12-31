import { describeElement, OVER_WINDOW_UI } from "@/client/lib/wheel-target";
import { captureException } from "@/client/lib/capture-exception";
import { keepListening } from "@/client/lib/keep-listening";
import { focusPage, returnKeyboardFromAgent } from "@/client/lib/keyboard-home";
import { onKeyboardLentToPage } from "@/client/lib/keyboard-loan";
import {
  dialogInFront,
  isPageOnSideWithoutKeyboard,
  PAGE_ON_SCREEN,
} from "@/client/lib/keyboard-place";
import {
  askAfterKeyboard,
  callOffKeyboardSends,
  forgetPageKeyboard,
  handKeyboardBackFromParked,
  onHostBlur,
  pageLostKeyboard,
  pagePressed,
  pageTookKeyboard,
  passKeyboardTo,
  recordHostFocus,
  releaseGuestFocus,
  setPagePool,
  takeKeyboardOnArrival,
} from "@/client/lib/page-keyboard";
import {
  IDLE_LOAD,
  type LoadEvent,
  type LoadStage,
  type LoadState,
  nextLoad,
} from "@/client/lib/load-stage";
import { inPage, pageZoom } from "@/client/lib/page-zoom";
import { printPage } from "@/client/lib/print-page";
import { pageTyped } from "@/client/lib/typing";
import { noteWakeOnlyArea, partInside } from "@/client/lib/wake-only-areas";
import { mainClient } from "@/client/rpc/main-client";
import {
  BROWSER_GUEST_VIEWPORT,
  BROWSER_ZOOM_MAX,
  BROWSER_ZOOM_MIN,
  type BrowserGuestTarget,
  browserPartition,
} from "@/shared/browser";
import { type GuestState, type GuestStateMessage } from "@/shared/guest-state";
import { WINDOW_LAYERS } from "@/client/lib/window-layers";
import { ladderZoomAtMost } from "@/shared/zoom";
import {
  AGENT_PAGE_LAYOUT_WIDTH,
  AGENT_PAGE_MIN_ZOOM,
} from "@instrument-org/shared";
import {
  PAGE_EDGE_CHANNEL,
  PAGE_LAYER_CHANNEL,
  PAGE_REMOTE_CHANNEL,
  type PageRemoteMessage,
} from "@/shared/browser-guest-channels";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { omit, sleep } from "radashi";

// Backoff before re-establishing a dropped desired-targets stream so a hard
// transport failure doesn't spin.
const RECONNECT_DELAY_MS = 500;

// A guest is a remote frame, and Blink rasterizes one only within its
// compositing rect: this document's viewport, outset by 15% of that viewport on
// each side to cover scrolling, then clamped to the frame's own size
// (`RemoteFrameView::ComputeCompositingRect`). So a guest laid out beyond
// `innerWidth`/`innerHeight` x 1.3 is painted only that far, while it and
// `Page.getLayoutMetrics` both keep reporting the size it was laid out at --
// nothing downstream can tell a cropped frame from a whole one. The exact bound
// is `v + 2 * ceil(0.15 * v)`, never below `1.3v`, so flooring the product stays
// under it and absorbs device-pixel rounding as well. The viewport it follows is
// this window's, not the OS window's, which is why `innerWidth` is the input,
// times the page's zoom as every size here is (see below).
// See docs/findings/browser-guest-raster-cap.md.
const GUEST_RASTER_BUDGET = 1.3;

/**
 * Renderer-owned pool of browser `<webview>` guests. The main process owns
 * which targets should exist and streams that desired set over
 * `browser.live.targets`; this pool reconciles to it (mount on add, dispose
 * on remove). Each guest is appended to `document.body` and kept there for its
 * lifetime so React reconciliation / a host subtree being hidden never unmounts
 * it (which would drop its compositor surface and break capture + input).
 *
 * Two visibility modes:
 *  - paint-host: laid out at the guest's logical size but visually hidden
 *    (`opacity: 0.001`), used whenever nothing is showing the guest. Chromium
 *    still paints it on-screen, so `wc.capturePage()` capture and CDP input keep
 *    working headlessly (capture needs the guest composited into the window,
 *    which is why we can't truly hide it; a covered or minimized window is made
 *    to draw by the main process's `whileEmbedderComposites`). A guest main
 *    has put to sleep is parked with `visibility: hidden` instead, drawing
 *    nothing until a command or a slot wakes it (`guest-sleep.ts`).
 *  - visible: positioned over a host slot (e.g. the task page's browser panel,
 *    measured by that component) and scaled to fit, with input enabled.
 *
 * A host shows its guest only while its own surface is on screen (a task's
 * browser panel while its tab is the foreground tab, see use-active-tab) and
 * parks it otherwise; hosts on screen together each show their own, stacked
 * by the `layer` they hand showOverSlot. Every size and place here is in the
 * window's own px, which the guests are laid out in and main reads: the page's
 * px times its zoom (`pageZoom`), which `inPage` writes as a style
 * of the page's. The main process owns guest existence
 * via the desired-targets stream; the host slot only toggles paint-host vs
 * visible. Hiding/closing the slot never disposes a guest.
 */

/** Out of sight, yet still painted by Chromium (see the paint-host mode above). */
const PARKED_OPACITY = "0.001";

interface Bounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface PooledWebview {
  // Whether main put the guest to sleep, which hides it while parked so it
  // draws nothing. A slot showing it wakes it.
  asleep: boolean;
  // Whether the guest still holds the blank document it is mounted on, from
  // before its first page commits. A slot showing it keeps it out of sight
  // until then, since Chromium paints that document in its color scheme's
  // canvas, black under a dark theme, rather than letting the app show
  // through.
  blankStart: boolean;
  container: HTMLDivElement;
  // Whether a page has drawn in the guest, or its load ended with nothing to
  // draw (`onFirstDraw`).
  drawn: boolean;
  // What the window draws over the page (`overPageOf`): the container's last
  // child, so it stands over the webview wherever the container goes.
  overPage: HTMLDivElement;
  // A size the agent asked this guest to lay out at, which outranks the size
  // it parks at otherwise (see `lastVisibleBounds`). Null for a guest nobody
  // has asked about.
  desiredSurface: null | { height: number; width: number };
  // Generation of the entry this guest was mounted for. A destroy+recreate of
  // the same targetId bumps it, so reconcile knows to dispose this guest and
  // mount a fresh one rather than reusing an element bound to a dead entry.
  generation: number;
  // Whether main was last told a slot shows this guest. Main's record of a
  // new guest starts parked, as this does.
  /** Nothing yet: a guest handed over from another window starts out counted as shown. */
  lastReportedShown: boolean | undefined;
  // Last size reported to main, so a park/show cycle that lands on the same
  // number doesn't re-send it.
  lastReportedSurface: null | { height: number; width: number };
  // The guest as everything outside the pool drives it, from the element's
  // dom-ready on: before it, every one of the element's methods throws.
  handle: GuestHandle | null;
  // Last size the guest was shown at, which it keeps while parked when that
  // was in a host above the pane (a draft window), since it is shown there
  // again; a guest last shown in the pane, or never shown, parks at its
  // pane's size (`paneSizeOf`).
  lastVisibleBounds: Bounds | null;
  shownAbovePane: boolean;
  // Whether main started the guest ahead as the window's spare and no tab
  // has taken it yet (`takeSpareId`).
  spare: boolean;
  targetId: BrowserTargetId;
  webview: WebviewElement;
}

/** Each guest's `LoadStage`, kept from its first event on. */
const loadStages = new WeakMap<WebviewElement, LoadStage>();

import { type GuestEventMap, type GuestHandle } from "./guest-handle";
import { onFirstDraw } from "./first-draw";
import {
  claimPopupSlot,
  getPopup,
  getPopupElement,
  initPopupPool,
  isPopupShown,
  isPopupTarget,
  popupElements,
  reconcilePopups,
  withdrawPopupSlot,
} from "./popup-pool";

export type { GuestEventMap, GuestHandle };

// Subset of Electron's `<webview>` tag API the pool drives. Only the pool
// holds the element; everything else reaches the guest through its
// GuestHandle.
interface WebviewElement extends HTMLElement {
  canGoBack(): boolean;
  canGoForward(): boolean;
  /** The page as it looks now, for a surface that holds a picture of it over a reload. */
  capturePage(): Promise<{ toDataURL: () => string }>;
  executeJavaScript(code: string): Promise<unknown>;
  findInPage(
    text: string,
    options?: { findNext?: boolean; forward?: boolean },
  ): number;
  getTitle(): string;
  getURL(): string;
  getWebContentsId(): number;
  getZoomFactor(): number;
  goBack(): void;
  goForward(): void;
  isLoading(): boolean;
  loadURL(url: string): Promise<void>;
  openDevTools(): void;
  reload(): void;
  reloadIgnoringCache(): void;
  /** A message to the guest's preload, on a channel it listens on. */
  send(channel: string, ...args: unknown[]): void;
  setZoomFactor(factor: number): void;
  stop(): void;
  stopFindInPage(
    action: "activateSelection" | "clearSelection" | "keepSelection",
  ): void;
}

const { height: VIEW_H, width: VIEW_W } = BROWSER_GUEST_VIEWPORT;

// Round the visible guest's bottom corners to match the browser panel's
// rounded-xl frame (inner radius, inside the 1px border). Whether Chromium
// actually clips the `<webview>` guest to this radius is build-dependent; the
// container also sets overflow:hidden to give it the best chance.
const VISIBLE_BOTTOM_RADIUS = "0.6875rem";

const pool = new Map<BrowserTargetId, PooledWebview>();

// The size the window's pane last showed a page at, which a parked guest is
// laid out at, so a page opened behind the one on screen, or put away while
// the pane resized, is already that size when its tab comes up rather than
// relaying out from another one in front of the person.
let paneSize: null | { height: number; width: number } = null;

// The size each pane last showed a page at, by the pane its tab stands in (a
// side of a tab group, two of which stand side by side at widths of their
// own), and the pane each page's tab stands in, as `setPagePanes` was last
// told. A page whose pane has shown nothing yet parks at `paneSize`.
const paneSizes = new Map<string, { height: number; width: number }>();
let pagePanes: ReadonlyMap<BrowserTargetId, string> = new Map();

// How long the pane's size holds before parked guests follow it, so dragging
// a window edge does not relayout every page behind the one on screen at
// each frame.
const PANE_SETTLE_MS = 150;
let paneSettle: ReturnType<typeof setTimeout> | undefined;

/**
 * The color a page paints behind its content: its root's or its body's
 * background, or, where both show through, the canvas its color scheme
 * gives it (Chromium's own white, or its dark #121212). Read without
 * touching the page's document.
 */
const PAGE_BACKDROP_SCRIPT = `(() => {
  for (const element of [document.documentElement, document.body]) {
    const color = element ? getComputedStyle(element).backgroundColor : "";
    if (color && color !== "transparent" && !/^rgba\\(.*,\\s*0\\)$/.test(color)) {
      return color;
    }
  }
  const scheme = document.documentElement ? getComputedStyle(document.documentElement).colorScheme : "";
  const dark = /\\bdark\\b/.test(scheme) && (!/\\blight\\b/.test(scheme) || matchMedia("(prefers-color-scheme: dark)").matches);
  return dark ? "rgb(18, 18, 18)" : "rgb(255, 255, 255)";
})()`;

/**
 * Each guest's state as main last said it (`GuestState`), which its handle
 * answers from, since asking the element is a call to main that holds the
 * window until main answers. Kept by the guest's web contents, so a guest
 * made again for its target never answers with the last one's. A guest main
 * has said nothing of, or has said is gone, has none.
 */
const guestStates = new Map<number, GuestState>();

function noteGuestState({ state, targetId, webContentsId }: GuestStateMessage) {
  const was = guestStates.get(webContentsId);
  if (!state) {
    guestStates.delete(webContentsId);
    return;
  }
  guestStates.set(webContentsId, state);
  const pooled = pool.get(targetId);
  if (!was || pooled?.handle?.webContentsId !== webContentsId) {
    return;
  }
  // Electron has no event for either change, and each can come with no
  // event of the guest's at all.
  if (was.zoom !== state.zoom) {
    pooled.webview.dispatchEvent(new Event("zoom-set"));
  }
  if (
    was.canGoBack !== state.canGoBack ||
    was.canGoForward !== state.canGoForward
  ) {
    pooled.webview.dispatchEvent(new Event("steps-set"));
  }
}

// The slot currently showing each guest.
const paintOwners = new Map<BrowserTargetId, symbol>();

// A popup's page is held by a pool of its own, and is ready from the start.
setPagePool({
  // A spare is never shown or focused until a tab takes it.
  count: () =>
    [...pool.values()].filter((pooled) => !pooled.spare).length +
    popupElements().length,
  guestOf: (targetId) =>
    pool.get(targetId)?.webview ?? getPopupElement(targetId) ?? undefined,
  guests: () => [
    ...[...pool].map(([targetId, pooled]): [BrowserTargetId, HTMLElement] => [
      targetId,
      pooled.webview,
    ]),
    ...popupElements(),
  ],
  isShownInSlot: (targetId) =>
    paintOwners.has(targetId) || isPopupShown(targetId),
  readyGuestOf: (targetId) => {
    const pooled = pool.get(targetId);
    return pooled
      ? pooled.handle
        ? pooled.webview
        : undefined
      : (getPopupElement(targetId) ?? undefined);
  },
});

interface SlotClaim {
  bottomRadius: string;
  bounds: Bounds;
  /** The part of the window the slot is seen through, which the guest is cut to. */
  clip?: Bounds;
  layer: number;
  /** The width a page an agent opened first lays out at, when this slot is narrower (see showOverSlot). */
  layoutWidth?: number;
  renderedSize: null | undefined | { height: number; width: number };
  /** Whether a press over the slot would reach it (see showOverSlot). */
  takesPointer: boolean;
  // Order the slot first asked in, which breaks a tie between two slots on one
  // layer in favor of the newer; re-measuring keeps a slot's place.
  since: number;
}

// Every slot asking to show each guest, by the slot. Several can be on screen
// for one page at once (a chat inline in the pane and grown in a window over
// it, the task open in two tabs), and the guest can stand in only one: the
// frontmost slot has it, the newer on a tie, and when that slot lets go it
// passes to the next still asking. Without the record, whichever slot measured
// last would take the page, and a slot under a window could pull it out from
// under the window that draws it.
const slotClaims = new Map<BrowserTargetId, Map<symbol, SlotClaim>>();
let nextClaimOrder = 0;

// Agent-requested guest sizes, kept beside the pool rather than only on the
// pooled entry: main replays them when this stream subscribes, which can happen
// before the target's guest has mounted, and a recreated guest should come back
// at the size the model last asked for.
const desiredSurfaces = new Map<
  BrowserTargetId,
  { height: number; width: number }
>();

// The zoom an agent's page is at so it lays out at its agent layout width
// (`agentLayouts`) in the slot showing it, while that is not 100%. It holds
// across the tab's navigations until the person zooms the page themselves,
// which takes it out of here, and is what the address field's zoom chip tells
// apart from the person's own zoom.
const agentZooms = new Map<BrowserTargetId, number>();

// The width an agent's page lays out at in whatever slot shows it, refit to
// the slot's width each time the slot is measured: the desktop width a page
// the agent opened starts at (`desktop`), which only ever zooms out and only
// in a slot that asks for it, or the width the agent asked for with a viewport
// request, which zooms in too when narrower than the desktop width. A page
// the person opened gets the desktop width when an agent starts working in it
// (`untilHidden`), in any slot or parked, until it has been out of sight a
// while (`RESTORE_AFTER_HIDDEN_MS`). One zoomed while parked (`unseen`) keeps
// it until a slot has shown it, since nobody has seen it change. The person
// zooming the page takes it out.
const agentLayouts = new Map<
  BrowserTargetId,
  { desktop: boolean; unseen?: true; untilHidden?: true; width: number }
>();

// The narrowest a parked page an agent works in is laid out at, so the
// desktop width fits it at the least zoom an agent's page gets. A pane
// narrower than that would leave it under the desktop width at any zoom.
const AGENT_PARKED_MIN_WIDTH = Math.ceil(
  AGENT_PAGE_LAYOUT_WIDTH * AGENT_PAGE_MIN_ZOOM,
);

// How long a page zoomed for the agent until hidden stays out of sight before
// it goes back to its site's zoom: past a tab switched away and back, a split
// being rearranged, or a slot measured again.
const RESTORE_AFTER_HIDDEN_MS = 5000;

// The pages zoomed for the agent until hidden that are out of sight, by the
// timer that puts each back on its site's zoom.
const restoreTimers = new Map<BrowserTargetId, ReturnType<typeof setTimeout>>();

// Targets a slot asking for a desktop width has shown, so a page the agent
// opened is given the desktop width once, by the first such slot, and not
// again after the person has zoomed it themselves.
const shownOnce = new Set<BrowserTargetId>();

// `shownOnce` and `agentLayouts` belong to the tab rather than to one mounting
// of its guest, so they outlive a guest put away while its tab stays in the
// window (a discard, a crash remount), and are forgotten once the tab has left
// the window (`pagePanes`) and its guest is gone. A viewport the agent asked
// for before its guest mounts keeps its layout until main takes it back.
function forgetAgentLayoutUnlessHeld(targetId: BrowserTargetId) {
  if (
    pool.has(targetId) ||
    pagePanes.has(targetId) ||
    desiredSurfaces.has(targetId)
  ) {
    return;
  }
  agentLayouts.delete(targetId);
  shownOnce.delete(targetId);
}

// Ids of targets whose guest has attached, mirrored from the desired-targets
// stream so the UI can show the live guest vs a placeholder without a second
// polled endpoint, and whose element here is ready to drive (see
// publishAttached).
let attachedFromMain: ReadonlySet<BrowserTargetId> = new Set();
let attachedTargets: ReadonlySet<BrowserTargetId> = new Set();
const targetListeners = new Set<() => void>();

export function getAttachedTargetsSnapshot(): ReadonlySet<BrowserTargetId> {
  return attachedTargets;
}

/**
 * Who walks each page's tab when a step is asked of the page (a thumb button
 * over it, a history chord in it, its menu's Back or Forward, its panel's
 * arrows), by the page's target.
 */
const thumbHandlers = new Map<
  BrowserTargetId,
  (direction: "back" | "forward") => void
>();

/**
 * Guests the window stepped through their own history, by target, until the
 * navigation the step makes is seen: a step is not a page going somewhere
 * new, and does not drop what its tab had ahead of it.
 */
const traversals = new Set<BrowserTargetId>();

/**
 * Steps a guest through its own history, marked as a step for whoever hears
 * the navigation it makes. False when the guest has nowhere to go that way
 * or is not ready.
 */
export function goGuest(
  targetId: BrowserTargetId,
  direction: "back" | "forward",
): boolean {
  const guest = getGuest(targetId);
  if (!guest) {
    return false;
  }
  traversals.add(targetId);
  if (guest.step(direction)) {
    return true;
  }
  traversals.delete(targetId);
  return false;
}

/** Whether a step `goGuest` made has yet to land. */
export function hasGuestTraversal(targetId: BrowserTargetId): boolean {
  return traversals.has(targetId);
}

/** Whether the guest's latest navigation was a step `goGuest` made, which this answers once. */
export function takeGuestTraversal(targetId: BrowserTargetId): boolean {
  return traversals.delete(targetId);
}

/**
 * The id of the window's spare guest, for a page tab about to open to open
 * under: the guest main started ahead (`spare-guests.ts` in main) is then
 * that tab's, with none to start. Undefined while no spare is up, where the
 * tab mints an id and main starts its guest. `loads` says the tab opens at
 * an address, which keeps the guest out of sight in its slot until that page
 * commits, as a new guest is, rather than showing its blank document.
 */
export function takeSpareId({
  loads,
}: {
  loads: boolean;
}): BrowserTargetId | undefined {
  for (const pooled of pool.values()) {
    // Up on both sides, its blank document loaded: a load of it ending
    // after this would bring the guest into sight early.
    if (
      pooled.spare &&
      !pooled.blankStart &&
      attachedTargets.has(pooled.targetId)
    ) {
      pooled.spare = false;
      delete pooled.container.dataset.spare;
      pooled.blankStart = loads;
      mainClient.browser.spareTaken
        .call({ targetId: pooled.targetId })
        .catch(() => {
          // Main only uses this to close a spare whose tab never opens;
          // unheard, the tab's own open still makes the spare its page.
        });
      return pooled.targetId;
    }
  }
  return undefined;
}

/**
 * The element what the window draws over a target's page goes in (the
 * agent's glow and chip, a cover held through a reload), through `OverPage`:
 * a layer inside the guest's own container, so it has the page's box, corners
 * and clip, parks with it, and stands over it whatever the tree around the
 * slot does. The slot's tree cannot promise that, since the guest stands on
 * the body and any stacking context around the slot falls under it. Null
 * until the guest is ready, for a popup (whose page is main's view), and once
 * it is gone; `subscribeAttachedTargets` tells of each change.
 */
export function overPageOf(targetId: BrowserTargetId): HTMLElement | null {
  const pooled = pool.get(targetId);
  return pooled?.handle ? pooled.overPage : null;
}

/** A target's guest, once it is ready to be driven; null until then and once it is gone. */
export function getGuest(targetId: BrowserTargetId): GuestHandle | null {
  return pool.get(targetId)?.handle ?? getPopup(targetId);
}

/**
 * Where a point in a target's page, in the window's px from its corner,
 * stands in this one, for an overlay keeping clear of the pointer. Null while
 * the target has no guest.
 */
export function pagePointInWindow(
  targetId: BrowserTargetId,
  point: { x: number; y: number },
): null | { x: number; y: number } {
  const webview = pool.get(targetId)?.webview;
  if (!webview) {
    return null;
  }
  const page = webview.getBoundingClientRect();
  const zoom = pageZoom();
  return { x: page.left + point.x / zoom, y: page.top + point.y / zoom };
}

/** The reverse of `pagePointInWindow`, for a point in the window's px from the window's corner. */
export function windowPointInPage(
  targetId: BrowserTargetId,
  point: { x: number; y: number },
): null | { x: number; y: number } {
  const webview = pool.get(targetId)?.webview;
  if (!webview) {
    return null;
  }
  const page = webview.getBoundingClientRect();
  const zoom = pageZoom();
  return { x: point.x - page.left * zoom, y: point.y - page.top * zoom };
}

/**
 * The element a target's guest stands in on the body, for an overlay drawing
 * the page to count as its own; null until the guest is mounted and once it
 * is gone.
 */
export function getGuestElement(targetId: BrowserTargetId): HTMLElement | null {
  return pool.get(targetId)?.container ?? getPopupElement(targetId);
}

/**
 * Subscribe to the main process's desired-targets stream and reconcile the pool
 * to it. Call once at startup; returns an unsubscribe function. This is the pool's
 * only lifeline, so it must survive a dropped stream: if the subscription errors
 * (transport reset, main-process RPC restart) it reconnects after a short backoff
 * rather than silently freezing every future mount/dispose. Resubscribing always
 * receives the current set, so no guest is stranded across the gap.
 */
export function initBrowserPool(): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  document.addEventListener("focusin", recordHostFocus);
  document.addEventListener("pointerdown", callOffKeyboardSends, true);
  document.addEventListener("fullscreenchange", onFullScreenChange);
  window.addEventListener("resize", onWindowResize);

  async function run() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription = await mainClient.browser.live.targets.call(
          undefined,
          { signal },
        );
        for await (const targets of subscription) {
          reconcile(targets);
        }
      } catch (error) {
        // Read through `controller` so control-flow analysis doesn't narrow the
        // loop-top guard's `signal.aborted` to a constant false here: abort can
        // flip it across the await, which is exactly the teardown case.
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  async function runFocusRestores() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription =
          await mainClient.browser.events.restoreHostFocus.call(undefined, {
            signal,
          });
        for await (const { taken } of subscription) {
          returnKeyboardFromAgent({ taken });
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  async function runPagePresses() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription = await mainClient.browser.events.pagePressed.call(
          undefined,
          { signal },
        );
        for await (const { targetId } of subscription) {
          pagePressed(targetId);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  async function runPageTyping() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription = await mainClient.browser.events.pageTyped.call(
          undefined,
          { signal },
        );
        for await (const _typed of subscription) {
          pageTyped();
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  async function runPageSteps() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription = await mainClient.browser.events.stepPage.call(
          undefined,
          { signal },
        );
        for await (const { direction, targetId } of subscription) {
          stepPage(targetId, direction);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  async function runZoomOutsForAgent() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription =
          await mainClient.browser.events.zoomOutForAgent.call(undefined, {
            signal,
          });
        for await (const { targetId } of subscription) {
          zoomOutForAgent(targetId);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  async function runGuestSurfaces() {
    while (true) {
      if (signal.aborted) {
        return;
      }
      try {
        const subscription =
          await mainClient.browser.events.setGuestSurface.call(undefined, {
            signal,
          });
        for await (const { size, targetId } of subscription) {
          applyDesiredSurface(targetId, size);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }

  // Report before subscribing to anything: main refuses an agent's viewport
  // request until it knows what this window can render.
  reportRasterBudget();

  void run();
  void runFocusRestores();
  void runPagePresses();
  void runPageTyping();
  window.addEventListener("blur", onHostBlur, { signal });
  document.addEventListener("visibilitychange", reportInView, { signal });
  reportInView();
  const stopAskingAfterKeyboard = onKeyboardLentToPage(askAfterKeyboard);
  void runGuestSurfaces();
  void runZoomOutsForAgent();
  void runPageSteps();
  // A page whose zoom main moved with its site's, which its readout reads
  // again.
  void keepListening({
    signal,
    start: (streamSignal) =>
      mainClient.browser.events.pageZoomed.call(undefined, {
        signal: streamSignal,
      }),
    onEach: ({ targetId }) => {
      pool.get(targetId)?.webview.dispatchEvent(new Event("zoom-set"));
    },
  });
  followLoadFailures(signal);
  followMissedWheels(signal);
  const stopPopups = initPopupPool({
    onLoaded: notifyShownPageLoaded,
    onShownChange: notifyShown,
  });
  const stopGuestStates = window.api.onGuestState?.(noteGuestState);

  return () => {
    controller.abort();
    clearTimeout(paneSettle);
    stopPopups();
    stopGuestStates?.();
    stopAskingAfterKeyboard();
    document.removeEventListener("focusin", recordHostFocus);
    document.removeEventListener("pointerdown", callOffKeyboardSends, true);
    document.removeEventListener("fullscreenchange", onFullScreenChange);
    window.removeEventListener("resize", onWindowResize);
  };
}

const shownPageLoadedListeners = new Set<() => void>();

function notifyShownPageLoaded() {
  for (const listener of shownPageLoadedListeners) {
    listener();
  }
}

/** Calls `listener` each time a page a slot shows finishes loading. */
export function onShownPageLoaded(listener: () => void) {
  shownPageLoadedListeners.add(listener);
  return () => {
    shownPageLoadedListeners.delete(listener);
  };
}

/**
 * A step for one page: the surface showing it walks its tab, which runs out
 * into the tab's own history at either end; with none, the page steps its
 * own history, as a browser would.
 */
export function stepPage(
  targetId: BrowserTargetId,
  direction: "back" | "forward",
) {
  const handler = thumbHandlers.get(targetId);
  if (handler) {
    handler(direction);
    return;
  }
  goGuest(targetId, direction);
}

/**
 * Takes the thumb buttons pressed over one page, and the history chords
 * pressed in it, for the surface showing it, until the returned function lets
 * them go. The latest surface to ask has
 * them, since it is the one drawing the page.
 */
export function onPageThumb(
  targetId: BrowserTargetId,
  handler: (direction: "back" | "forward") => void,
): () => void {
  thumbHandlers.set(targetId, handler);
  return () => {
    if (thumbHandlers.get(targetId) === handler) {
      thumbHandlers.delete(targetId);
    }
  };
}

type PageEdge = "down" | "escape" | "up";

/**
 * Who hears the keys each page had no use for (see `PAGE_EDGE_CHANNEL`), by
 * the page's target.
 */
const edgeHandlers = new Map<BrowserTargetId, (edge: PageEdge) => void>();

/** Who is offered an Escape any page had no use for, the latest first; see `onUnusedEscape`. */
const unusedEscapeHandlers: (() => boolean)[] = [];

/** Pages with something of their own open over them that Escape closes (see `PAGE_LAYER_CHANNEL`). */
const layeredPages = new Set<BrowserTargetId>();

/** Whether the page has something of its own open over it that Escape closes. */
export function pageHasLayer(targetId: BrowserTargetId) {
  return layeredPages.has(targetId);
}

/** Drives a local page while the keyboard stays beside it; see `PAGE_REMOTE_CHANNEL`. */
export function drivePage(
  targetId: BrowserTargetId,
  message: PageRemoteMessage,
) {
  getGuest(targetId)?.send(PAGE_REMOTE_CHANNEL, message);
}

/**
 * Takes the keys one page had no use for, until the returned function lets
 * them go. The latest surface to ask has them.
 */
export function onPageEdge(
  targetId: BrowserTargetId,
  handler: (edge: PageEdge) => void,
): () => void {
  edgeHandlers.set(targetId, handler);
  return () => {
    if (edgeHandlers.get(targetId) === handler) {
      edgeHandlers.delete(targetId);
    }
  };
}

/**
 * Offers an Escape a local page had no use for to `handler`, until the
 * returned function is called: for a card floating over the window that
 * leaves the keyboard in the page. True takes it, ahead of the page's own
 * `onPageEdge`. A card behind an open dialog is not offered it.
 */
export function onUnusedEscape(handler: () => boolean): () => void {
  unusedEscapeHandlers.unshift(handler);
  return () => {
    const at = unusedEscapeHandlers.indexOf(handler);
    if (at !== -1) {
      unusedEscapeHandlers.splice(at, 1);
    }
  };
}

/**
 * Withdraw a slot's claim on the guest. The guest passes to the frontmost slot
 * still asking for it, or parks in paint-host (laid out + painted, but not
 * shown) when none is, so a backgrounded panel can't hide the guest another
 * panel is showing.
 */
export function setPaintHost(targetId: BrowserTargetId, owner: symbol) {
  if (isPopupTarget(targetId)) {
    withdrawPopupSlot(targetId, owner);
    return;
  }
  const claims = slotClaims.get(targetId);
  claims?.delete(owner);
  if (claims?.size === 0) {
    slotClaims.delete(targetId);
  }
  placeGuest(targetId);
}

/**
 * Show the guest over a host slot, sized to the slot's bounds, in the window's
 * px, so it fills dynamically (no letterbox). Resizing/moving a painted guest keeps it
 * alive, so this can fire freely on every resize. No-ops if the guest doesn't
 * exist (the main process owns creation via the desired-targets stream).
 * Records `owner`'s claim on the guest, which holds until setPaintHost
 * withdraws it; the guest stands in whichever claiming slot is frontmost.
 *
 * `renderedSize`, when given, shrinks and centers the webview element within
 * `bounds` to that size instead of filling it -- purely a visual/compositing
 * crop, used for the panel's device-preview menu so a device narrower or
 * shorter than the panel doesn't just flush its rendered content into a
 * corner. The guest's actual emulated layout (what the page inside thinks
 * its viewport is) is set separately via `mainClient.browser.setEmulatedDevice`
 * (CDP, main-process side): Electron does not reliably re-layout an
 * already-loaded guest just because its host element was resized, so that
 * concern and this one are deliberately independent -- see device-emulation.ts.
 */
export function showOverSlot(
  targetId: BrowserTargetId,
  bounds: Bounds,
  owner: symbol,
  renderedSize?: null | { height: number; width: number },
  // Where the shown guest stands among the window's own layers (`WINDOW_LAYERS`).
  // The page layer by default, over the window's ordinary content and under every
  // floating layer; a host that itself floats (Quick Look) names a layer
  // above its own, since a guest under an opaque host is a page nobody sees.
  layer: number = WINDOW_LAYERS.page,
  // The radius of the host's bottom corners, which the guest is clipped to so
  // it does not stand square past a rounder frame or round inside a square one:
  // one length for both, or two, the bottom left's and then the bottom right's.
  bottomRadius = VISIBLE_BOTTOM_RADIUS,
  // The part of the window the slot can be seen through, for a slot inside a
  // scroller: the guest is cut to it, since a guest on the body is no child
  // of the scroller to be clipped by it.
  clip?: Bounds,
  // The width a page an agent opened lays out at while this slot is narrower:
  // the page is zoomed out to lay out at that width and fit the slot, and
  // follows the slot's width as it changes. A slot without one shows a page at
  // its own width, unless the agent asked for a viewport.
  layoutWidth?: number,
  // Whether a press over the slot would reach it, from the slot's own
  // `pointer-events`. A modal layer (a menu, a dialog) turns them off on
  // everything beneath it, and the guest stands on the body outside the
  // slot's tree, so it follows the slot rather than taking presses meant
  // for the layer drawn over it.
  takesPointer = true,
) {
  if (isPopupTarget(targetId)) {
    claimPopupSlot(targetId, owner, {
      bounds,
      ...(clip === undefined ? {} : { clip }),
      layer,
      takesPointer,
    });
    return;
  }
  if (!pool.has(targetId)) {
    return;
  }
  const claims = slotClaims.get(targetId) ?? new Map<symbol, SlotClaim>();
  slotClaims.set(targetId, claims);
  claims.set(owner, {
    bottomRadius,
    bounds,
    ...(clip === undefined ? {} : { clip }),
    layer,
    ...(layoutWidth === undefined ? {} : { layoutWidth }),
    renderedSize,
    since: claims.get(owner)?.since ?? nextClaimOrder++,
    takesPointer,
  });
  // A slot of the window's own showing the page a tab's press put up takes
  // it from there (`showInPlaceOf`).
  if (owner !== PRESS_OWNER) {
    claims.delete(PRESS_OWNER);
  }
  placeGuest(targetId);
}

const shownListeners = new Set<() => void>();

function notifyShown() {
  for (const listener of shownListeners) {
    listener();
  }
}

/**
 * Whether a slot shows the guest: in a group that is up, in a pane on
 * screen. Live work for a page (a watch on its file) hangs off this, so a
 * page out of sight costs nothing until it is shown again.
 */
export function isGuestShown(targetId: BrowserTargetId): boolean {
  return (
    pool.get(targetId)?.lastReportedShown === true || isPopupShown(targetId)
  );
}

/**
 * Whether a slot shows a guest whose first page has nothing to see yet: one
 * still out of sight there (`blankStart`), or in sight and not drawn.
 */
export function isShownPageBlank(): boolean {
  for (const pooled of pool.values()) {
    if (
      pooled.lastReportedShown === true &&
      (pooled.blankStart || !pooled.drawn)
    ) {
      return true;
    }
  }
  return false;
}

const drawnListeners = new Set<() => void>();

function notifyDrawn() {
  for (const listener of drawnListeners) {
    listener();
  }
}

/**
 * Whether a target's guest has drawn a page since it was made
 * (`onFirstDraw`): false while it has none. A popup's page, which main draws,
 * always counts as drawn.
 */
export function hasDrawnPage(targetId: BrowserTargetId): boolean {
  return isPopupTarget(targetId) || pool.get(targetId)?.drawn === true;
}

/** useSyncExternalStore glue for {@link hasDrawnPage}. */
export function subscribeDrawnPages(listener: () => void): () => void {
  drawnListeners.add(listener);
  return () => {
    drawnListeners.delete(listener);
  };
}

/** useSyncExternalStore glue for {@link isGuestShown}. */
export function subscribeGuestShown(listener: () => void): () => void {
  shownListeners.add(listener);
  return () => {
    shownListeners.delete(listener);
  };
}

/** useSyncExternalStore glue for {@link attachedTargets} (see use-browser-targets). */
export function subscribeAttachedTargets(listener: () => void): () => void {
  targetListeners.add(listener);
  return () => {
    targetListeners.delete(listener);
  };
}

// Record a size the agent asked for. A parked guest is put at it, at its own
// size. A guest a slot shows keeps the slot's bounds, since the user is looking
// at it, and lays out at the width asked for by zooming to fit the slot, which
// it also does whenever a slot shows a guest asked about while parked. Clearing
// the request lays the page out at the slot's own width again.
function applyDesiredSurface(
  targetId: BrowserTargetId,
  size: null | { height: number; width: number },
) {
  if (size) {
    desiredSurfaces.set(targetId, size);
    agentLayouts.set(targetId, { desktop: false, width: size.width });
  } else {
    desiredSurfaces.delete(targetId);
    if (agentLayouts.get(targetId)?.desktop === false) {
      agentLayouts.delete(targetId);
      const pooled = pool.get(targetId);
      if (pooled && agentZooms.has(targetId)) {
        setAgentZoom(pooled, 1);
      }
    }
  }

  const pooled = pool.get(targetId);
  if (!pooled) {
    return;
  }
  pooled.desiredSurface = size;
  if (paintOwners.has(targetId)) {
    placeGuest(targetId);
    return;
  }
  // At its own size a parked guest lays out at the size asked for only unzoomed.
  if (size && agentZooms.has(targetId)) {
    setAgentZoom(pooled, 1);
  }
  applyPaintHost(pooled);
}

// Zoom a guest for the agent's side, as the address field's chip shows it.
// Main zooms it, keeping the zoom to this guest: a page's zoom is otherwise
// its site's, and would reach the person's own tabs on the same site.
function setAgentZoom(pooled: PooledWebview, factor: number) {
  if (factor === 1) {
    agentZooms.delete(pooled.targetId);
  } else {
    agentZooms.set(pooled.targetId, factor);
  }
  // Once main has zoomed it, so a chip reading the guest's own zoom (the
  // agent's zoom gone back to 100%) reads the new one.
  void zoomAlone(pooled.targetId, factor).finally(() => {
    pooled.webview.dispatchEvent(new Event("zoom-set"));
  });
  const shownAt = paintOwners.has(pooled.targetId)
    ? pooled.lastVisibleBounds
    : null;
  if (shownAt) {
    reportEffectiveSurface(pooled, layoutOf(pooled, shownAt));
  }
}

// Lay a page out at the desktop width, for an agent starting to work in it,
// on screen or parked, until it has been out of sight a while after a slot
// showed it. A page already at an agent's width, or zoomed by the person, is
// left as it is.
function zoomOutForAgent(targetId: BrowserTargetId) {
  const pooled = pool.get(targetId);
  if (!pooled || agentLayouts.has(targetId)) {
    return;
  }
  const shown = paintOwners.has(targetId);
  agentLayouts.set(targetId, {
    desktop: true,
    ...(shown ? {} : { unseen: true as const }),
    untilHidden: true,
    width: AGENT_PAGE_LAYOUT_WIDTH,
  });
  if (shown) {
    placeGuest(targetId);
  } else {
    applyPaintHost(pooled);
  }
}

// Puts a page zoomed for the agent until hidden back on its site's zoom once
// it has stayed out of sight; shown again before then, it keeps the zoom.
function restoreOnceHidden(targetId: BrowserTargetId, hidden: boolean) {
  if (!hidden) {
    clearTimeout(restoreTimers.get(targetId));
    restoreTimers.delete(targetId);
    return;
  }
  const layout = agentLayouts.get(targetId);
  if (
    restoreTimers.has(targetId) ||
    layout?.untilHidden !== true ||
    layout.unseen === true
  ) {
    return;
  }
  restoreTimers.set(
    targetId,
    setTimeout(() => {
      restoreTimers.delete(targetId);
      const pooled = pool.get(targetId);
      if (
        !pooled ||
        paintOwners.has(targetId) ||
        agentLayouts.get(targetId)?.untilHidden !== true
      ) {
        return;
      }
      agentLayouts.delete(targetId);
      agentZooms.delete(targetId);
      applyPaintHost(pooled);
      void safe(mainClient.browser.rejoinSiteZoom.call({ targetId })).then(
        () => {
          pooled.webview.dispatchEvent(new Event("zoom-set"));
        },
      );
    }, RESTORE_AFTER_HIDDEN_MS),
  );
}

// Zoom the guest so it lays out at its agent layout width in the slot showing
// it, once the guest can be driven. A viewport request a slot answers is spent
// as a size, so parking the guest keeps the slot's size rather than the size
// asked. The desktop width zooms out only, and only in a slot asking for it.
function fitAgentLayout(
  pooled: PooledWebview,
  bounds: Bounds,
  slotLayoutWidth: number | undefined,
) {
  const { targetId } = pooled;
  const layout = agentLayouts.get(targetId);
  if (!layout || !pooled.handle) {
    return;
  }
  if (!layout.desktop) {
    desiredSurfaces.delete(targetId);
    pooled.desiredSurface = null;
  }
  // The desktop width zooms out to the browser's own zoom stops, so the chip
  // reads 90% rather than 99% and the page lays out at least that wide. A
  // requested viewport fits in whole percents, so a side being dragged wider
  // zooms the page a step at a time rather than on every pixel. Only one
  // narrower than the desktop width (a phone's) zooms in: one at the desktop
  // width or wider asks for the desktop layout, which a wide side already
  // gives at 100%.
  const zoomInAtMost =
    layout.width < AGENT_PAGE_LAYOUT_WIDTH ? BROWSER_ZOOM_MAX : 1;
  const zoom = layout.desktop
    ? slotLayoutWidth === undefined && layout.untilHidden !== true
      ? 1
      : Math.max(
          AGENT_PAGE_MIN_ZOOM,
          ladderZoomAtMost(Math.min(1, bounds.width / layout.width)),
        )
    : Math.round(
        Math.min(
          zoomInAtMost,
          Math.max(BROWSER_ZOOM_MIN, bounds.width / layout.width),
        ) * 100,
      ) / 100;
  if (zoom !== (agentZooms.get(targetId) ?? 1)) {
    setAgentZoom(pooled, zoom);
  }
}

function zoomAlone(targetId: BrowserTargetId, factor: number) {
  return mainClient.browser.zoomGuestAlone.call({ factor, targetId });
}

/** The zoom the agent's side gave the target's page, while the person has not zoomed it themselves. */
export function agentZoomOf(targetId: BrowserTargetId): number | undefined {
  return agentZooms.get(targetId);
}

// On-screen-sized but visually hidden. NOT display:none / far-offscreen, which
// would drop the compositor surface and break CDP capture/input. Held at the
// size it will be shown at (its pane's, or a default before a pane has shown a
// page) so showing it doesn't jump, and clamped to what this window can
// actually rasterize: a guest shown in a panel is bounded by the window anyway,
// but the default is not, so in a window narrower than 985px or shorter than
// 616px it would otherwise park over the cap. A page an agent works in until
// hidden is zoomed to lay out at the desktop width at that size, as a slot
// would zoom it, and parks no narrower than the desktop width fits at the
// least zoom, which relays it out when a slot that narrow shows it.
function applyPaintHost(pooled: PooledWebview) {
  const { container, desiredSurface, webview } = pooled;
  const budget = maxRasterSize();
  const requested =
    desiredSurface ??
    (pooled.shownAbovePane
      ? pooled.lastVisibleBounds
      : paneSizeOf(pooled.targetId));
  const zoomedUntilHidden =
    desiredSurface === null &&
    agentLayouts.get(pooled.targetId)?.untilHidden === true;
  const width = Math.min(
    Math.max(
      requested?.width ?? VIEW_W,
      zoomedUntilHidden ? AGENT_PARKED_MIN_WIDTH : 0,
    ),
    budget.width,
  );
  const height = Math.min(requested?.height ?? VIEW_H, budget.height);
  if (zoomedUntilHidden) {
    fitAgentLayout(pooled, { height, width, x: 0, y: 0 }, undefined);
  }
  reportEffectiveSurface(pooled, layoutOf(pooled, { height, width }));

  Object.assign(container.style, {
    borderRadius: "",
    contain: "layout paint size style",
    height: inPage(height),
    left: "0",
    opacity: PARKED_OPACITY,
    overflow: "hidden",
    pointerEvents: "none",
    position: "fixed",
    top: "0",
    transform: "translate3d(0, 0, 0)",
    // A sleeping guest is hidden outright, which stops it drawing; main has
    // turned its background throttling back on to go with it.
    visibility: pooled.asleep ? "hidden" : "visible",
    width: inPage(width),
    willChange: "transform",
    zIndex: String(WINDOW_LAYERS.parked),
  } satisfies Partial<CSSStyleDeclaration>);
  // Out of the window's Tab order, which would otherwise carry the keyboard
  // into a page no one can see: a parked page that is awake still draws, so
  // the browser counts it among what can take focus. `inert` would do it too,
  // but reaches into the page, where an agent may be at work.
  webview.setAttribute("tabindex", "-1");

  Object.assign(webview.style, {
    borderRadius: "",
    height: inPage(height),
    left: "",
    position: "",
    top: "",
    transform: "",
    transformOrigin: "",
    width: inPage(width),
  } satisfies Partial<CSSStyleDeclaration>);
}

function disposeWebview(targetId: BrowserTargetId) {
  forgetPageKeyboard(targetId);
  const pooled = pool.get(targetId);
  if (!pooled) {
    return;
  }
  pooled.container.remove();
  noteWakeOnlyArea(targetId, null);
  pool.delete(targetId);
  if (pooled.handle) {
    guestStates.delete(pooled.handle.webContentsId);
  }
  paintOwners.delete(targetId);
  slotClaims.delete(targetId);
  clearTimeout(restoreTimers.get(targetId));
  restoreTimers.delete(targetId);
  layeredPages.delete(targetId);
  // The zoom was this guest's own; the next one is zoomed again from the
  // layout. A layout until hidden ends with the guest out of sight.
  agentZooms.delete(targetId);
  if (agentLayouts.get(targetId)?.untilHidden === true) {
    agentLayouts.delete(targetId);
  }
  forgetAgentLayoutUnlessHeld(targetId);
  if (pooled.lastReportedShown === true) {
    notifyShown();
  }
  notifyDrawn();
}

// Guest creation happens only here, driven by `reconcile` off the main
// process's desired-targets stream. The host slot never creates a guest: it can
// only show/park one that already exists (see showOverSlot/setPaintHost), so a
// stale "active" host can't resurrect a target the main process just destroyed.
function ensureWebview(
  targetId: BrowserTargetId,
  generation: number,
  spare: boolean,
): PooledWebview {
  const existing = pool.get(targetId);
  if (existing) {
    return existing;
  }

  const container = document.createElement("div");
  // Read by perf scripts that count the window's page guests.
  if (spare) container.dataset.spare = "";
  // `webview` is a custom element (enabled by webviewTag on the host window);
  // cast to the subset of its tag API we drive.
  const webview = document.createElement("webview") as WebviewElement;
  // The partition encodes the target id so `will-attach-webview` can route the
  // attach; main overrides the actual session there (partition is just a
  // carrier, see browserPartition).
  webview.setAttribute("partition", browserPartition(targetId));
  webview.setAttribute("src", "about:blank");
  // Permit window.open so a genuine sign-in popup reaches the main process's
  // window-open handler (which allows only real popups; see manager.ts). Without
  // this attribute Chromium blocks every `<webview>` popup before the handler
  // runs, which hangs OAuth "Continue with Google" flows.
  webview.setAttribute("allowpopups", "true");
  webview.style.border = "0";

  // Report real DOM focus/blur so the main process can target keyboard
  // commands (zoom, back/forward) at this guest. WebContents#isFocused() is
  // unreliable for `<webview>` guests, but focus/blur on the element itself
  // tracks the host document's activeElement correctly.
  webview.addEventListener("focus", () => {
    pageTookKeyboard(targetId, webview);
  });
  webview.addEventListener("blur", () => {
    pageLostKeyboard(targetId);
  });
  // A key the page had no use for, for whoever walks what it is shown
  // beside; and whether something of the page's is open over it.
  webview.addEventListener("ipc-message", (event) => {
    // The guest's message, as Electron's `<webview>` fires it.
    const { args, channel } = event as Event & {
      args?: unknown[];
      channel?: string;
    };
    if (channel === PAGE_LAYER_CHANNEL) {
      if (args?.[0] === true) {
        layeredPages.add(targetId);
      } else {
        layeredPages.delete(targetId);
      }
      return;
    }
    if (channel !== PAGE_EDGE_CHANNEL) {
      return;
    }
    const [edge] = args ?? [];
    if (
      edge === "escape" &&
      dialogInFront() === null &&
      unusedEscapeHandlers.some((handler) => handler())
    ) {
      return;
    }
    if (edge === "up" || edge === "down" || edge === "escape") {
      edgeHandlers.get(targetId)?.(edge);
    }
  });

  // A new document has nothing of its own open until it says so. The agent's
  // zoom is given again on each one, as a document from another site is laid
  // out at its own zoom while the guest still answers with the old one.
  webview.addEventListener("did-navigate", () => {
    layeredPages.delete(targetId);
    const zoom = agentZooms.get(targetId);
    if (zoom !== undefined) {
      void zoomAlone(targetId, zoom);
    }
  });

  // A page's load to a new document (`LoadStage`), moved on by each event
  // that says something about it.
  let load: LoadState = IDLE_LOAD;
  const follow = (event: LoadEvent) => {
    load = nextLoad(load, event);
    loadStages.set(webview, load.stage);
  };
  webview.addEventListener("did-start-loading", () => {
    follow({ type: "did-start-loading" });
  });
  webview.addEventListener("did-start-navigation", (event) => {
    // The navigation's own fields, as Electron's `<webview>` fires them.
    const { isInPlace, isMainFrame } = event as Event &
      GuestEventMap["did-start-navigation"];
    follow({ isInPlace, isMainFrame, type: "did-start-navigation" });
  });
  webview.addEventListener("did-navigate", () => {
    follow({ type: "did-navigate" });
  });
  webview.addEventListener("dom-ready", () => {
    follow({ type: "dom-ready" });
  });
  webview.addEventListener("did-stop-loading", () => {
    follow({ type: "did-stop-loading" });
    if (pool.get(targetId)?.lastReportedShown === true) {
      notifyShownPageLoaded();
    }
  });

  // A file's page keeps the color it paints behind itself on its element, so
  // the moment between one file's document going and the next one's first
  // paint (a folder of pages walked with the arrows) shows that color, which
  // the next page most often shares, rather than the surface behind the page.
  webview.addEventListener("did-stop-loading", () => {
    if (!pooled.handle?.url().startsWith("file:")) {
      return;
    }
    webview
      .executeJavaScript(PAGE_BACKDROP_SCRIPT)
      .then((color) => {
        if (typeof color === "string" && color !== "") {
          webview.style.backgroundColor = color;
        }
      })
      .catch(() => {
        // A page gone, or one refusing the script, keeps the color it had.
      });
  });

  const overPage = document.createElement("div");
  Object.assign(overPage.style, {
    borderRadius: "inherit",
    inset: "0",
    // A page's picture stands under the rest of what is drawn here.
    isolation: "isolate",
    pointerEvents: "none",
    position: "absolute",
  } satisfies Partial<CSSStyleDeclaration>);
  container.append(webview, overPage);
  document.body.append(container);

  const pooled: PooledWebview = {
    asleep: false,
    blankStart: true,
    container,
    desiredSurface: desiredSurfaces.get(targetId) ?? null,
    drawn: false,
    generation,
    handle: null,
    lastReportedShown: undefined,
    lastReportedSurface: null,
    lastVisibleBounds: null,
    overPage,
    shownAbovePane: false,
    spare,
    targetId,
    webview,
  };
  // The guest comes into sight with its first page, which draws nothing until
  // it paints, so the app shows through until then; or, when it stays on the
  // blank document, once that has loaded.
  const endBlankStart = () => {
    if (!pooled.blankStart) {
      return;
    }
    pooled.blankStart = false;
    if (pool.get(targetId) === pooled && paintOwners.has(targetId)) {
      container.style.opacity = "1";
    }
  };
  webview.addEventListener("did-navigate", (event) => {
    // The address, as Electron's `<webview>` fires it.
    const { url } = event as Event & GuestEventMap["did-navigate"];
    if (url !== "about:blank") {
      endBlankStart();
    }
  });
  webview.addEventListener("did-stop-loading", endBlankStart);
  onFirstDraw(webview, () => {
    pooled.drawn = true;
    notifyDrawn();
  });
  // The element's methods throw until its guest is dom-ready, so the guest is
  // handed out only from then on.
  webview.addEventListener(
    "dom-ready",
    () => {
      if (pool.get(targetId) === pooled) {
        pooled.handle = guestHandle(
          webview,
          targetId,
          webview.getWebContentsId(),
        );
        const zoom = agentZooms.get(targetId);
        if (zoom !== undefined) {
          void zoomAlone(targetId, zoom);
        }
        if (paintOwners.has(targetId)) {
          placeGuest(targetId);
        }
        publishAttached();
        passKeyboardTo(targetId);
      }
    },
    { once: true },
  );
  pool.set(targetId, pooled);
  applyPaintHost(pooled);
  return pooled;
}

/**
 * The handle over one element. What it reads of the page (its address,
 * title, steps, load and zoom) is what main last said of the guest
 * (`guestStates`), and the element is asked only for a guest main has said
 * nothing of. Every such ask and every act goes through `guard`, so a guest
 * that has gone since it was handed out answers as an empty page rather than
 * throwing at whoever asked.
 */
function guestHandle(
  webview: WebviewElement,
  targetId: BrowserTargetId,
  webContentsId: number,
): GuestHandle {
  const guard = <T>(read: () => T, otherwise: T): T => {
    try {
      return read();
    } catch {
      return otherwise;
    }
  };
  let isLeaving = false;
  const kept = () => guestStates.get(webContentsId);
  // Main clears it, and says what steps the guest has then.
  const clearHistory = () =>
    safe(mainClient.browser.clearHistory.call({ targetId }));
  const allowSound = () => {
    if (document.hasFocus()) {
      void safe(mainClient.browser.allowPageSound.call({ targetId }));
    }
  };
  return {
    allowSound,
    canGoBack: () =>
      !isLeaving &&
      (kept()?.canGoBack ?? guard(() => webview.canGoBack(), false)),
    canGoForward: () =>
      !isLeaving &&
      (kept()?.canGoForward ?? guard(() => webview.canGoForward(), false)),
    capture: async () => {
      try {
        return (await webview.capturePage()).toDataURL();
      } catch {
        return null;
      }
    },
    leaveHistory: async (left) => {
      isLeaving = true;
      await mainClient.browser.keepHistory
        .call({ ...left, leaving: true, targetId })
        .catch(clearHistory)
        .finally(() => {
          isLeaving = false;
          webview.dispatchEvent(new Event("history-left"));
        });
    },
    clearHistory: () => {
      void clearHistory();
    },
    favicons: () => [],
    find: (text, options) => {
      guard(() => webview.findInPage(text, options), 0);
    },
    isLoading: () => kept()?.loading ?? guard(() => webview.isLoading(), false),
    loadStage: () => loadStages.get(webview) ?? "idle",
    load: (url) => {
      allowSound();
      return webview.loadURL(url);
    },
    on: (event, listener) => {
      // Electron fires these as DOM events carrying its own fields, which
      // the DOM's types know nothing of; GuestEventMap names them.
      const relay = (fired: Event) => {
        listener(fired as unknown as Parameters<typeof listener>[0]);
      };
      webview.addEventListener(event, relay);
      return () => {
        webview.removeEventListener(event, relay);
      };
    },
    openDevTools: () => {
      guard(() => {
        webview.openDevTools();
      }, undefined);
    },
    print: () => {
      printPage(webContentsId);
    },
    reload: ({ byItself = false, ignoreCache = false } = {}) => {
      if (!byItself) {
        allowSound();
      }
      guard(() => {
        if (ignoreCache) {
          webview.reloadIgnoringCache();
        } else {
          webview.reload();
        }
      }, undefined);
    },
    run: (code) => webview.executeJavaScript(code),
    send: (channel, ...args) => {
      guard(() => {
        webview.send(channel, ...args);
      }, undefined);
    },
    setZoom: (factor) => {
      // The person's own zoom, which the agent's side never gives back.
      agentZooms.delete(targetId);
      agentLayouts.delete(targetId);
      // Main zooms it, as its site's zoom, which it remembers for the site.
      void safe(mainClient.browser.zoomGuest.call({ factor, targetId })).then(
        () => {
          webview.dispatchEvent(new Event("zoom-set"));
        },
      );
    },
    // Asks the element, since a step is refused on what it answers: a state
    // a moment old would drop a press, or step a guest with nowhere to go.
    step: (direction) =>
      !isLeaving &&
      guard(() => {
        if (direction === "back" && webview.canGoBack()) {
          allowSound();
          webview.goBack();
          return true;
        }
        if (direction === "forward" && webview.canGoForward()) {
          allowSound();
          webview.goForward();
          return true;
        }
        return false;
      }, false),
    stop: () => {
      guard(() => {
        webview.stop();
      }, undefined);
    },
    stopFind: (action) => {
      guard(() => {
        webview.stopFindInPage(action);
      }, undefined);
    },
    targetId,
    title: () => kept()?.title ?? guard(() => webview.getTitle(), ""),
    url: () => kept()?.url ?? guard(() => webview.getURL(), ""),
    webContentsId,
    zoom: () => kept()?.zoom ?? guard(() => webview.getZoomFactor(), 1),
  };
}

/** The largest guest this window can rasterize in full. */
function maxRasterSize() {
  const zoom = pageZoom();
  return {
    height: Math.floor(window.innerHeight * zoom * GUEST_RASTER_BUDGET),
    width: Math.floor(window.innerWidth * zoom * GUEST_RASTER_BUDGET),
  };
}

// The budget follows the window, so a guest parked at a size the window could
// afford stops being affordable when the window shrinks under it, and main's
// answer to the next viewport request goes stale. Only parked guests need
// re-sizing: a guest a slot is showing is re-measured against the slot, which
// the window bounds anyway.
function onWindowResize() {
  reportRasterBudget();
  parkAgain();
}

function parkAgain() {
  for (const [targetId, pooled] of pool) {
    if (!paintOwners.has(targetId)) {
      applyPaintHost(pooled);
    }
  }
}

function paneSizeOf(targetId: BrowserTargetId) {
  const pane = pagePanes.get(targetId);
  return (pane === undefined ? undefined : paneSizes.get(pane)) ?? paneSize;
}

// A pane is a slot on the window's own layer; a host above it (a draft
// window, a look) shows its page at a size of its own.
function notePaneSize(
  targetId: BrowserTargetId,
  size: { height: number; width: number },
) {
  const pane = pagePanes.get(targetId);
  const kept = pane === undefined ? undefined : paneSizes.get(pane);
  const same = (other: null | undefined | typeof size) =>
    other?.width === size.width && other.height === size.height;
  if (same(paneSize) && (pane === undefined || same(kept))) {
    return;
  }
  paneSize = size;
  if (pane !== undefined) {
    paneSizes.set(pane, size);
  }
  clearTimeout(paneSettle);
  paneSettle = setTimeout(parkAgain, PANE_SETTLE_MS);
}

/**
 * Says which pane each page's tab stands in, whole on each change: a parked
 * page is laid out at the size its own pane last showed a page at, so a tab
 * behind the one up on either side of a group comes up at its side's width.
 */
export function setPagePanes(panes: ReadonlyMap<BrowserTargetId, string>) {
  pagePanes = panes;
  // A page already up was shown before its pane was known.
  for (const [targetId, pooled] of pool) {
    const pane = panes.get(targetId);
    if (
      pane !== undefined &&
      paintOwners.has(targetId) &&
      !pooled.shownAbovePane &&
      pooled.lastVisibleBounds &&
      !paneSizes.has(pane)
    ) {
      const { height, width } = pooled.lastVisibleBounds;
      paneSizes.set(pane, { height, width });
    }
  }
  for (const targetId of new Set([...agentLayouts.keys(), ...shownOnce])) {
    forgetAgentLayoutUnlessHeld(targetId);
  }
  const standing = new Set(panes.values());
  for (const pane of paneSizes.keys()) {
    if (!standing.has(pane)) {
      paneSizes.delete(pane);
    }
  }
  parkAgain();
}

/**
 * A page in HTML full screen (a video's full-screen button) makes its
 * `<webview>` this document's full-screen element, so it stands in the top
 * layer over the whole window, whatever its container's opacity or bounds,
 * and Electron puts the window in full screen for it (and back as it was when
 * the page leaves). One no slot is showing would cover the app with a page
 * nobody chose to look at, and take no clicks, since its container takes
 * none; it leaves full screen instead. Leaving from this document rather than
 * the page's means the page cannot refuse.
 */
function leaveFullScreen(pooled: PooledWebview) {
  if (
    document.fullscreenElement === pooled.webview &&
    !paintOwners.has(pooled.targetId)
  ) {
    document.exitFullscreen().catch(() => {});
  }
}

function onFullScreenChange() {
  for (const pooled of pool.values()) {
    if (document.fullscreenElement !== pooled.webview) {
      continue;
    }
    leaveFullScreen(pooled);
    // Esc reaches the page only while it holds the keyboard, which a page an
    // agent sent into full screen need not.
    if (
      paintOwners.has(pooled.targetId) &&
      !isPageOnSideWithoutKeyboard(pooled.targetId)
    ) {
      focusPage(pooled.webview);
    }
  }
}

/** A `clip-path` cutting a guest at `bounds` to the part of it inside `clip`. */
function clipInset(bounds: Bounds, clip: Bounds): string {
  const top = Math.max(0, clip.y - bounds.y);
  const left = Math.max(0, clip.x - bounds.x);
  const bottom = Math.max(0, bounds.y + bounds.height - (clip.y + clip.height));
  const right = Math.max(0, bounds.x + bounds.width - (clip.x + clip.width));
  // Under a hundredth is what a zoom's rounding leaves of none.
  return top + left + bottom + right < 0.01
    ? ""
    : `inset(${[top, right, bottom, left].map(inPage).join(" ")})`;
}

/** Puts the guest in the frontmost slot asking for it, or parks it when none is. */
function placeGuest(targetId: BrowserTargetId) {
  const pooled = pool.get(targetId);
  if (!pooled) {
    return;
  }
  let winner: [symbol, SlotClaim] | undefined;
  // A page a tab's press took the place of stays parked until the render
  // that switches tabs, however its slot still asks (`showInPlaceOf`).
  const claims = pressed?.leaving === targetId ? [] : slotClaims.get(targetId);
  for (const entry of claims ?? []) {
    const [, claim] = entry;
    if (
      !winner ||
      claim.layer > winner[1].layer ||
      (claim.layer === winner[1].layer && claim.since > winner[1].since)
    ) {
      winner = entry;
    }
  }
  reportShown(pooled, winner !== undefined);
  restoreOnceHidden(targetId, winner === undefined);
  if (!winner) {
    paintOwners.delete(targetId);
    pooled.webview.removeAttribute(PAGE_ON_SCREEN);
    noteWakeOnlyArea(targetId, null);
    releaseGuestFocus(targetId);
    applyPaintHost(pooled);
    leaveFullScreen(pooled);
    return;
  }
  const [
    owner,
    {
      bottomRadius,
      bounds,
      clip,
      layer,
      layoutWidth,
      renderedSize,
      takesPointer,
    },
  ] = winner;
  const [bottomLeft = bottomRadius, bottomRight = bottomLeft] = bottomRadius
    .trim()
    .split(/\s+/);
  const corners = `0 0 ${bottomRight} ${bottomLeft}`;
  paintOwners.set(targetId, owner);
  pooled.webview.setAttribute(PAGE_ON_SCREEN, "");
  pooled.webview.removeAttribute("tabindex");
  pooled.lastVisibleBounds = bounds;
  noteWakeOnlyArea(targetId, partInside(bounds, clip));
  pooled.shownAbovePane = layer > WINDOW_LAYERS.page;
  if (layer === WINDOW_LAYERS.page) {
    notePaneSize(targetId, { height: bounds.height, width: bounds.width });
  }
  // A page an agent opened, zoomed while parked before any slot showed it,
  // keeps its desktop width as one first shown here does, rather than going
  // back to its site's zoom once hidden.
  if (layoutWidth !== undefined && !shownOnce.has(targetId)) {
    shownOnce.add(targetId);
    const current = agentLayouts.get(targetId);
    if (current === undefined || current.unseen === true) {
      agentLayouts.set(targetId, { desktop: true, width: layoutWidth });
    }
  }
  const seen = agentLayouts.get(targetId);
  if (seen?.unseen === true) {
    agentLayouts.set(targetId, omit(seen, ["unseen"]));
  }
  fitAgentLayout(pooled, bounds, layoutWidth);
  // After the commit that put it here, once the view it replaced is gone.
  queueMicrotask(() => {
    passKeyboardTo(targetId);
  });
  reportEffectiveSurface(
    pooled,
    layoutOf(pooled, { height: bounds.height, width: bounds.width }),
  );
  const { container, webview } = pooled;

  Object.assign(container.style, {
    borderRadius: corners,
    clipPath: clip === undefined ? "" : clipInset(bounds, clip),
    contain: "layout paint size style",
    height: inPage(bounds.height),
    left: inPage(bounds.x),
    opacity: pooled.blankStart ? PARKED_OPACITY : "1",
    overflow: "hidden",
    pointerEvents: takesPointer ? "auto" : "none",
    position: "fixed",
    top: inPage(bounds.y),
    transform: "",
    visibility: "visible",
    width: inPage(bounds.width),
    willChange: "",
    zIndex: String(layer),
  } satisfies Partial<CSSStyleDeclaration>);

  if (renderedSize) {
    Object.assign(webview.style, {
      borderRadius: "",
      height: inPage(renderedSize.height),
      left: inPage((bounds.width - renderedSize.width) / 2),
      position: "absolute",
      top: inPage((bounds.height - renderedSize.height) / 2),
      transform: "",
      transformOrigin: "",
      width: inPage(renderedSize.width),
    } satisfies Partial<CSSStyleDeclaration>);
  } else {
    Object.assign(webview.style, {
      borderRadius: corners,
      height: inPage(bounds.height),
      left: "",
      position: "",
      top: "",
      transform: "",
      transformOrigin: "",
      width: inPage(bounds.width),
    } satisfies Partial<CSSStyleDeclaration>);
  }
}

/** Bring the pool in line with the desired target set: create any missing
 * guests, dispose any that are no longer wanted, and mirror the attached set. */
function reconcile(all: BrowserGuestTarget[]) {
  // A popup's page is drawn by main, in a view of its own (`popup-pool.ts`).
  reconcilePopups(all, publishAttached);
  const targets = all.filter((target) => !target.popup);
  const desired = new Set(targets.map((target) => target.id));
  for (const target of targets) {
    // A destroy+recreate of the same id (new generation) may reach us as a
    // single snapshot; dispose the stale guest first so ensureWebview mounts a
    // fresh one bound to the live entry instead of reusing the dead element.
    const pooled = pool.get(target.id);
    const isRemade =
      pooled !== undefined && pooled.generation !== target.generation;
    const hadKeyboard = isRemade && document.activeElement === pooled.webview;
    if (isRemade) {
      disposeWebview(target.id);
    }
    const kept = ensureWebview(
      target.id,
      target.generation,
      target.spare === true,
    );
    // Main's word that a tab has it; a spare taken here stays taken while
    // main has yet to hear of its tab.
    if (!target.spare) {
      kept.spare = false;
    }
    if (hadKeyboard) {
      takeKeyboardOnArrival(target.id);
    }
    if (kept.asleep !== target.asleep) {
      kept.asleep = target.asleep;
      if (!paintOwners.has(target.id)) {
        applyPaintHost(kept);
        if (kept.asleep) {
          handKeyboardBackFromParked(target.id);
        }
      }
    }
  }
  // Snapshot the keys to dispose first; disposeWebview mutates the pool.
  const stale = [...pool.keys()].filter((targetId) => !desired.has(targetId));
  for (const targetId of stale) {
    disposeWebview(targetId);
  }

  attachedFromMain = new Set(
    all.filter((target) => target.attached).map((target) => target.id),
  );
  publishAttached();
}

/**
 * The targets whose guest main reports attached and whose element is ready
 * here, replaced rather than mutated so it is a stable snapshot between
 * changes.
 */
function publishAttached() {
  attachedTargets = new Set(
    [...attachedFromMain].filter(
      (targetId) => pool.get(targetId)?.handle ?? getPopup(targetId),
    ),
  );
  for (const listener of targetListeners) {
    listener();
  }
}

// The size a page laid out in an element of `size` sees, at the guest's zoom.
function layoutOf(
  pooled: PooledWebview,
  size: { height: number; width: number },
): { height: number; width: number } {
  // The agent's zoom as set, since the guest answers with the old one until
  // the change reaches it.
  const zoom = agentZooms.get(pooled.targetId) ?? pooled.handle?.zoom() ?? 1;
  return {
    height: Math.round(size.height / zoom),
    width: Math.round(size.width / zoom),
  };
}

// Tell main what the guest is actually laid out at. `desiredSurfaces` in main
// keeps what an agent asked for, so that a guest returns to it when the window
// grows back; this is the other half, and what a window-dimension probe should
// be answered with. Without it a granted size that the window later shrank under
// would keep being reported as though it still held.
function reportEffectiveSurface(
  pooled: PooledWebview,
  size: { height: number; width: number },
) {
  const last = pooled.lastReportedSurface;
  if (last?.width === size.width && last.height === size.height) {
    return;
  }
  pooled.lastReportedSurface = size;
  void mainClient.browser.syncGuestSurface.call({
    height: size.height,
    targetId: pooled.targetId,
    width: size.width,
  });
}

// Tell main whether a slot shows the guest or it is parked. A parked guest is
// still laid out and painted, so main has no other way to tell, and it grants
// a page full screen only in a guest a slot shows.
function reportShown(pooled: PooledWebview, shown: boolean) {
  if (pooled.lastReportedShown === shown) {
    return;
  }
  pooled.lastReportedShown = shown;
  notifyShown();
  void mainClient.browser.syncGuestShown.call({
    shown,
    targetId: pooled.targetId,
  });
}

// Tell main whether any of this window can be seen. A page up in it draws as
// though it can until main lets it rest.
function reportInView() {
  void mainClient.browser.syncWindowInView
    .call({ inView: !document.hidden })
    .catch(() => {
      // Nothing the person did, and a page main hears nothing about goes on
      // drawing.
    });
}

function reportRasterBudget() {
  void mainClient.browser.syncRasterBudget.call(maxRasterSize());
}

/**
 * Guests whose page the browser panel covers with a notice of its own: a
 * main-frame load that failed, or a page that arrived as an HTTP error,
 * which the panel may find empty. Followed here from the guests' own events,
 * on their way down to the element, since the panel hears them only while it
 * shows the page and a tab's press is ahead of the panel.
 */
const coveredLoads = new WeakSet<EventTarget>();

/** Whether a guest's last main-frame load failed or arrived as an HTTP error (`coveredLoads`), for `pageCoverOf`. */
export function hasFailedLoad(targetId: BrowserTargetId): boolean {
  const pooled = pool.get(targetId);
  return pooled !== undefined && coveredLoads.has(pooled.webview);
}

function followLoadFailures(signal: AbortSignal) {
  const options = { capture: true, signal };
  document.addEventListener(
    "did-fail-load",
    (event) => {
      // The failure's own fields, as Electron's `<webview>` fires them.
      const { errorCode, isMainFrame } = event as Event &
        GuestEventMap["did-fail-load"];
      // An aborted load (-3) is one a newer navigation took over.
      if (isMainFrame && errorCode !== -3 && event.target) {
        coveredLoads.add(event.target);
      }
    },
    options,
  );
  document.addEventListener(
    "did-navigate",
    (event) => {
      // The response's status, as Electron's `<webview>` fires it.
      const { httpResponseCode } = event as Event &
        GuestEventMap["did-navigate"];
      if (!event.target) {
        return;
      }
      if (httpResponseCode >= 400) {
        coveredLoads.add(event.target);
      } else {
        coveredLoads.delete(event.target);
      }
    },
    options,
  );
  for (const type of ["did-navigate-in-page", "did-start-loading"]) {
    document.addEventListener(
      type,
      (event) => {
        if (event.target) {
          coveredLoads.delete(event.target);
        }
      },
      options,
    );
  }
}

/** When each page last told main of a wheel that missed it. */
const missedWheelToldAt = new WeakMap<PooledWebview, number>();

/** How long a page waits before telling main of another missed wheel. */
const MISSED_WHEEL_GAP_MS = 30_000;

/**
 * A wheel over a shown page is routed to the page's own process and never
 * reaches this document, so one heard here aimed at a guest's element is a
 * wheel Chromium gave the window instead: the page has stopped taking the
 * wheel. So is one aimed at another of this document's elements inside a
 * shown page's box, short of a menu, dialog or popover drawn over it and of
 * what is drawn in the page's own container (`overPageOf`), with that element
 * named as `over`. Told to main for its log, at most once every
 * 30 seconds a page. See docs/follow-ups/pages-that-stop-taking-the-wheel.md.
 */
function followMissedWheels(signal: AbortSignal) {
  document.addEventListener(
    "wheel",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      for (const pooled of pool.values()) {
        if (!pooled.handle) {
          continue;
        }
        const onPage = target === pooled.webview;
        if (!onPage && !isOverShownPage(pooled, target, event)) {
          continue;
        }
        const toldAt = missedWheelToldAt.get(pooled);
        if (
          toldAt !== undefined &&
          event.timeStamp - toldAt < MISSED_WHEEL_GAP_MS
        ) {
          return;
        }
        missedWheelToldAt.set(pooled, event.timeStamp);
        const style = getComputedStyle(pooled.container);
        void safe(
          mainClient.browser.noteWheelMissedPage.call({
            asleep: pooled.asleep,
            opacity: style.opacity,
            over: onPage || !target ? undefined : describeElement(target),
            pointerEvents: style.pointerEvents,
            pressesOffBy: document.documentElement.hasAttribute("data-tab-held")
              ? "held"
              : getComputedStyle(document.body).pointerEvents === "none"
                ? "modal"
                : "nothing",
            targetId: pooled.targetId,
            visibility: style.visibility,
          }),
        );
        return;
      }
    },
    { capture: true, passive: true, signal },
  );
}

function isOverShownPage(
  pooled: PooledWebview,
  target: Element | null,
  event: WheelEvent,
) {
  if (
    pooled.lastReportedShown !== true ||
    !target ||
    target.closest(OVER_WINDOW_UI) ||
    pooled.overPage.contains(target)
  ) {
    return false;
  }
  const box = pooled.webview.getBoundingClientRect();
  return (
    event.clientX >= box.left &&
    event.clientX < box.right &&
    event.clientY >= box.top &&
    event.clientY < box.bottom
  );
}

/**
 * The claim a tab's press makes on the page it puts up, until the render
 * that switches tabs has the page's own slot say where it goes.
 */
const PRESS_OWNER = Symbol("tab-press");

/**
 * The page a tab's press put up over the slot of the page up, ahead of the
 * render that switches tabs, and the page it took the place of, which stays
 * parked until that render (`placeGuest`). One at a time.
 */
let pressed:
  | {
      arriving: BrowserTargetId;
      /** Whether the window's tabs have `arriving` up. */
      isUp: () => boolean;
      leaving: BrowserTargetId;
      onSettled: (isSwitched: boolean) => void;
    }
  | undefined;

/**
 * Whether `arriving` can stand over the slot `leaving` is shown in, exactly
 * as that slot shows a page, before the render that will put it there: it
 * is awake and painted with a page of its own, no slot already asks for it,
 * and `leaving` stands in the window's own layer, cut
 * by nothing around its slot and unscaled. Anything else waits for the render.
 */
export function canShowInPlaceOf(
  arriving: BrowserTargetId,
  leaving: BrowserTargetId,
): boolean {
  if (
    pressed ||
    arriving === leaving ||
    isPopupTarget(arriving) ||
    isPopupTarget(leaving) ||
    document.fullscreenElement !== null
  ) {
    return false;
  }
  const coming = pool.get(arriving);
  if (
    !coming?.handle ||
    coming.asleep ||
    coming.blankStart ||
    slotClaims.has(arriving)
  ) {
    return false;
  }
  const claim = shownClaim(leaving);
  return (
    claim !== undefined &&
    claim.layer === WINDOW_LAYERS.page &&
    (claim.clip === undefined || clipInset(claim.bounds, claim.clip) === "") &&
    !claim.renderedSize
  );
}

/**
 * Puts `arriving` over the slot `leaving` is shown in and parks `leaving`,
 * on a tab's press, so the page asked for is up in the next frame rather
 * than after the render that switches tabs. The render's own slots then
 * find each page where they want it: the arriving page's slot takes over
 * the press's claim (`showOverSlot`), and the leaving page stays parked
 * whatever its slot asks until `settlePress` hears the render. Returns
 * whether it did; false, with nothing changed, wherever `canShowInPlaceOf`
 * says no.
 */
export function showInPlaceOf(
  arriving: BrowserTargetId,
  leaving: BrowserTargetId,
  {
    isUp,
    layoutWidth,
    onSettled,
  }: {
    /** Whether the window's tabs have `arriving` up, read at each render until it settles. */
    isUp: () => boolean;
    /** The arriving page's slot's own (see showOverSlot). */
    layoutWidth: number | undefined;
    /** Called once a render has settled the press (true when it switched to `arriving`) or undone it (false). */
    onSettled: (isSwitched: boolean) => void;
  },
): boolean {
  const claim = shownClaim(leaving);
  if (!claim || !canShowInPlaceOf(arriving, leaving)) {
    return false;
  }
  pressed = { arriving, isUp, leaving, onSettled };
  showOverSlot(
    arriving,
    claim.bounds,
    PRESS_OWNER,
    null,
    0,
    claim.bottomRadius,
    claim.clip,
    layoutWidth,
    claim.takesPointer,
  );
  placeGuest(leaving);
  return true;
}

/**
 * Settles a press `showInPlaceOf` acted on, once a render shows what the
 * window's tabs say (`shown`, the page up, against `isUp`): the press's
 * claim goes, so the arriving page stays only where its own slot asks for
 * it, and the leaving page goes back to its slot's asking. When the render
 * switched tabs both are already where the slots put them and nothing moves;
 * when it did not (the tab moved off before the render, or another came up),
 * this puts back what the render shows. A render that has not caught up
 * with the tabs settles nothing; the one that does follows.
 */
export function settlePress(shown: BrowserTargetId | undefined) {
  if (!pressed) {
    return;
  }
  const { arriving, isUp, leaving, onSettled } = pressed;
  const isSwitched = shown === arriving;
  if (isUp() !== isSwitched) {
    return;
  }
  pressed = undefined;
  const claims = slotClaims.get(arriving);
  if (claims?.delete(PRESS_OWNER)) {
    if (claims.size === 0) {
      slotClaims.delete(arriving);
    }
    placeGuest(arriving);
  }
  if (slotClaims.has(leaving)) {
    placeGuest(leaving);
  }
  onSettled(isSwitched);
}

/** The claim of the slot showing a page, when one does. */
function shownClaim(targetId: BrowserTargetId): SlotClaim | undefined {
  const owner = paintOwners.get(targetId);
  return owner === undefined ? undefined : slotClaims.get(targetId)?.get(owner);
}
