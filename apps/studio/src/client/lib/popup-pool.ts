import { captureException } from "@/client/lib/capture-exception";
import { IDLE_LOAD, type LoadState, nextLoad } from "@/client/lib/load-stage";
import { PAGE_ON_SCREEN } from "@/client/lib/keyboard-place";
import { POPUP_PAGE } from "@/client/lib/page-element";
import {
  forgetPageKeyboard,
  passKeyboardTo,
  releaseGuestFocus,
} from "@/client/lib/page-keyboard";
import { inPage, pageZoom } from "@/client/lib/page-zoom";
import { printPage } from "@/client/lib/print-page";
import {
  followPopupKeyboard,
  hearPopupKeyboard,
} from "@/client/lib/popup-keyboard";
import { afterNextPaint } from "@/client/lib/tab-view-state";
import { noteWakeOnlyArea, partInside } from "@/client/lib/wake-only-areas";
import { mainClient } from "@/client/rpc/main-client";
import { type BrowserGuestTarget, type PopupState } from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { sleep } from "radashi";

import type { GuestEventMap, GuestHandle } from "./guest-handle";

/**
 * The tabs whose page is a page's popup. A popup's page is Chromium's own,
 * kept in a view main places over the window (`adoptPopup` in manager.ts),
 * so there is no `<webview>` here: the pool hands these targets to this one,
 * which tells main where the tab's slot is and drives the page through it. An
 * element stands for the page in the window's document (`isPageElement`), under
 * the view, for all that asks which page has the keyboard or is on screen.
 *
 * A native view draws over everything the window draws and takes every
 * press over it, so while a menu, a dialog or anything else of the window's
 * own floats over the slot, or the slot takes no presses (a tab or the
 * gutter held, a modal layer open), the view hides and a picture of the page
 * stands in its place. The find card and toasts leave the page in use, so it
 * starts below those instead (`BARS`).
 */

/** In the window's px, as the pool of pages is (`browser-pool.ts`). */
interface Bounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface Claim {
  bounds: Bounds;
  clip?: Bounds;
  layer: number;
  since: number;
  /** Whether a press over the slot would reach it (see `showOverSlot`). */
  takesPointer: boolean;
}

interface Popup {
  claims: Map<symbol, Claim>;
  // The picture that stands in the element while the view is hidden under the window's own layers.
  cover: HTMLDivElement;
  // Whether the picture shows in the view's place: the window's own layers
  // cover the slot, or the slot takes no presses.
  covered: boolean;
  // Stands for the page in the window's document.
  element: HTMLDivElement;
  handle: GuestHandle;
  listeners: Map<keyof GuestEventMap, Set<(event: never) => void>>;
  load: LoadState;
  // What main was last told: where the view stands, or nowhere.
  placed: Bounds | null;
  shown: boolean;
  state: PopupState;
  stopKeyboard: () => void;
  targetId: BrowserTargetId;
}

const popups = new Map<BrowserTargetId, Popup>();
const popupTargets = new Set<BrowserTargetId>();
let nextClaimOrder = 0;

// Anything of the window's own that floats over the page: Radix's menus,
// popovers and selects, dialogs, and whatever a class puts on one of the
// window's layers (`WINDOW_LAYERS` in window-layers.ts).
const FLOATING_LAYERS =
  '[data-radix-popper-content-wrapper], [role=dialog], [role=alertdialog], [class*="z-(--layer-"]';

// What floats at the top of the page while the person goes on using it: the
// find card and toasts. The view starts below them, as a browser's page does
// below its find bar, rather than standing still as a picture.
const BARS = "[data-page-find], [data-toast]";

/** The space between a bar and the page below it, in the window's px. */
const BAR_GAP = 8;

/** The most of the page bars may take, over which a picture stands in for it. */
const BARS_AT_MOST = 0.5;

/** What the pool of pages tells its own listeners of a popup, given as it starts (`initPopupPool`). */
type PopupListeners = {
  /** A popup a slot shows finished loading. */
  onLoaded: () => void;
  /** A slot took a popup, or let it go. */
  onShownChange: () => void;
};
let heardBy: PopupListeners = {
  onLoaded: () => undefined,
  onShownChange: () => undefined,
};

const RECONNECT_DELAY_MS = 1000;

/** Whether a target's page is a popup, which this pool rather than the `<webview>` pool holds. */
export function isPopupTarget(targetId: BrowserTargetId): boolean {
  return popupTargets.has(targetId);
}

/** A popup's handle, once its state has come; null for any other target. */
export function getPopup(targetId: BrowserTargetId): GuestHandle | null {
  return popups.get(targetId)?.handle ?? null;
}

/** The element that stands for the popup's page in the window. */
export function getPopupElement(targetId: BrowserTargetId): HTMLElement | null {
  return popups.get(targetId)?.element ?? null;
}

/** Every popup with its element. */
export function popupElements(): [BrowserTargetId, HTMLElement][] {
  return [...popups].map(([targetId, popup]) => [targetId, popup.element]);
}

/** Whether a slot shows the popup. */
export function isPopupShown(targetId: BrowserTargetId): boolean {
  return popups.get(targetId)?.shown === true;
}

/** Brings the pool in line with main's popup targets; `changed` fires once a handle is ready or gone. */
export function reconcilePopups(
  targets: readonly BrowserGuestTarget[],
  changed: () => void,
): void {
  const wanted = new Set(
    targets.filter((target) => target.popup).map((target) => target.id),
  );
  popupTargets.clear();
  for (const targetId of wanted) {
    popupTargets.add(targetId);
    if (!popups.has(targetId)) {
      void adopt(targetId, changed);
    }
  }
  for (const [targetId, popup] of popups) {
    if (!wanted.has(targetId)) {
      forgetPageKeyboard(targetId);
      popup.stopKeyboard();
      popup.element.remove();
      noteWakeOnlyArea(targetId, null);
      popups.delete(targetId);
      changed();
    }
  }
}

async function adopt(targetId: BrowserTargetId, changed: () => void) {
  const state = await mainClient.browser.popup.state
    .call({ targetId })
    .catch(() => {
      // A popup that closed before its state came is gone from main's
      // targets, and the next reconcile drops it here.
      return null;
    });
  if (!state || !popupTargets.has(targetId) || popups.has(targetId)) {
    return;
  }
  const cover = document.createElement("div");
  cover.dataset.popupPicture = targetId;
  Object.assign(cover.style, {
    backgroundPosition: "top left",
    backgroundRepeat: "no-repeat",
    backgroundSize: "100% auto",
    bottom: "0",
    display: "none",
    left: "0",
    position: "absolute",
    right: "0",
    top: "0",
  } satisfies Partial<CSSStyleDeclaration>);
  const element = document.createElement("div");
  element.setAttribute(POPUP_PAGE, targetId);
  // Never display: none, which would take the keyboard from it as its tab
  // moves from one slot to another.
  Object.assign(element.style, {
    outline: "none",
    pointerEvents: "none",
    position: "fixed",
  } satisfies Partial<CSSStyleDeclaration>);
  element.tabIndex = -1;
  element.append(cover);
  document.body.append(element);
  const popup: Popup = {
    claims: new Map(),
    cover,
    covered: false,
    element,
    handle: popupHandle(targetId, () => popups.get(targetId)),
    listeners: new Map(),
    load: state.loading ? { loading: true, stage: "waiting" } : IDLE_LOAD,
    placed: null,
    shown: false,
    state,
    stopKeyboard: followPopupKeyboard({
      element,
      isShown: () => isPopupShown(targetId),
      targetId,
    }),
    targetId,
  };
  popups.set(targetId, popup);
  changed();
}

/** Shows the popup over a slot, in whichever claiming slot is frontmost; see `showOverSlot`. */
export function claimPopupSlot(
  targetId: BrowserTargetId,
  owner: symbol,
  claim: Omit<Claim, "since">,
): void {
  const popup = popups.get(targetId);
  if (!popup) {
    return;
  }
  popup.claims.set(owner, {
    ...claim,
    since: popup.claims.get(owner)?.since ?? nextClaimOrder++,
  });
  place(popup);
  // After the commit that put it here, once the view it replaced is gone.
  queueMicrotask(() => {
    passKeyboardTo(targetId);
  });
}

/** Withdraws a slot's claim; see `setPaintHost`. */
export function withdrawPopupSlot(targetId: BrowserTargetId, owner: symbol) {
  const popup = popups.get(targetId);
  if (!popup?.claims.delete(owner)) {
    return;
  }
  place(popup);
}

function frontClaim(popup: Popup): Claim | undefined {
  let front: Claim | undefined;
  for (const claim of popup.claims.values()) {
    if (
      !front ||
      claim.layer > front.layer ||
      (claim.layer === front.layer && claim.since > front.since)
    ) {
      front = claim;
    }
  }
  return front;
}

function overlaps(a: DOMRect, b: Bounds) {
  const zoom = pageZoom();
  return (
    a.width > 0 &&
    a.height > 0 &&
    a.left * zoom < b.x + b.width &&
    a.right * zoom > b.x &&
    a.top * zoom < b.y + b.height &&
    a.bottom * zoom > b.y
  );
}

/** Whether a layer shows: the zoom pill stays mounted, clear, between uses. */
function isSeen(layer: Element) {
  const { opacity, visibility } = getComputedStyle(layer);
  return visibility !== "hidden" && opacity !== "0";
}

function isCovered(bounds: Bounds) {
  return [...document.querySelectorAll(FLOATING_LAYERS)].some(
    (layer) => isSeen(layer) && overlaps(layer.getBoundingClientRect(), bounds),
  );
}

/** The part of the slot below the bars over it, or null with next to none left. */
function belowBars(bounds: Bounds): Bounds | null {
  let { y } = bounds;
  for (const bar of document.querySelectorAll(BARS)) {
    const box = bar.getBoundingClientRect();
    if (overlaps(box, bounds)) {
      y = Math.max(y, Math.ceil(box.bottom * pageZoom()) + BAR_GAP);
    }
  }
  const taken = y - bounds.y;
  return taken > bounds.height * BARS_AT_MOST
    ? null
    : { ...bounds, height: bounds.height - taken, y };
}

function sameBounds(a: Bounds | null, b: Bounds | null) {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.x === b.x &&
      a.y === b.y &&
      a.width === b.width &&
      a.height === b.height)
  );
}

function tellMain(popup: Popup, bounds: Bounds | null) {
  if (sameBounds(popup.placed, bounds)) {
    return;
  }
  popup.placed = bounds;
  noteWakeOnlyArea(popup.targetId, bounds);
  // Where the view stands, for a run reading what main was told.
  popup.element.dataset.placed = bounds
    ? `${bounds.x},${bounds.y},${bounds.width}x${bounds.height}`
    : "";
  toMain(
    mainClient.browser.popup.place.call({
      bounds,
      targetId: popup.targetId,
    }),
  );
}

function reportShown(popup: Popup, shown: boolean) {
  if (popup.shown === shown) {
    return;
  }
  popup.shown = shown;
  popup.element.toggleAttribute(PAGE_ON_SCREEN, shown);
  // In the window's Tab order only while a person can see it.
  popup.element.tabIndex = shown ? 0 : -1;
  if (!shown) {
    releaseGuestFocus(popup.targetId);
  }
  heardBy.onShownChange();
  toMain(
    mainClient.browser.syncGuestShown.call({
      shown,
      targetId: popup.targetId,
    }),
  );
}

function place(popup: Popup) {
  const claim = frontClaim(popup);
  // The part of the slot that can be seen, for a slot inside a scroller.
  const bounds = claim ? partInside(claim.bounds, claim.clip) : null;
  reportShown(popup, claim !== undefined);
  if (!bounds) {
    popup.covered = false;
    popup.cover.style.display = "none";
    tellMain(popup, null);
    return;
  }
  Object.assign(popup.element.style, {
    height: inPage(bounds.height),
    left: inPage(bounds.x),
    top: inPage(bounds.y),
    width: inPage(bounds.width),
    zIndex: String(claim?.layer ?? 0),
  } satisfies Partial<CSSStyleDeclaration>);
  const free = belowBars(bounds);
  if (free && claim?.takesPointer !== false && !isCovered(free)) {
    popup.covered = false;
    popup.cover.style.display = "none";
    popup.cover.style.top = inPage(free.y - bounds.y);
    tellMain(popup, free);
    return;
  }
  if (popup.covered) {
    return;
  }
  popup.covered = true;
  // The picture first, then the view hides over it, so nothing blinks.
  void takePicture(popup).then(() => {
    if (popup.covered) {
      popup.cover.style.display = "block";
      tellMain(popup, null);
    }
  });
}

async function takePicture(popup: Popup) {
  const picture = await popup.handle.capture();
  if (picture) {
    popup.cover.style.backgroundImage = `url("${picture}")`;
  }
}

/** Puts a picture of each popup in sight behind its view, for a capture of the window, which leaves native views out. */
export async function picturePopupsBehind() {
  await Promise.all(
    [...popups.values()].map(async (popup) => {
      if (popup.placed) {
        await takePicture(popup);
      }
      if (popup.placed) {
        popup.cover.style.display = "block";
        await afterNextPaint();
      }
    }),
  );
}

/**
 * Sends main a placement or a page action. A call fails only when the popup
 * closed under it, which the next reconcile drops, so a failure is recorded
 * and nothing is shown.
 */
function toMain(call: Promise<unknown>) {
  call.catch(captureException);
}

function emit<K extends keyof GuestEventMap>(
  popup: Popup,
  name: K,
  detail: GuestEventMap[K],
) {
  for (const listener of popup.listeners.get(name) ?? []) {
    (listener as (detail: GuestEventMap[K]) => void)(detail);
  }
}

/** Takes main's word of a popup's state, saying what changed in it that no event of the page's says. */
function noteState(popup: Popup, state: PopupState) {
  const was = popup.state;
  popup.state = state;
  if (was.zoom !== state.zoom) {
    emit(popup, "zoom-set", {});
  }
  if (
    was.canGoBack !== state.canGoBack ||
    was.canGoForward !== state.canGoForward
  ) {
    emit(popup, "steps-set", {});
  }
}

function popupHandle(
  targetId: BrowserTargetId,
  current: () => Popup | undefined,
): GuestHandle {
  const act = (
    action:
      | "back"
      | "clearHistory"
      | "devTools"
      | "forward"
      | "reload"
      | "reloadIgnoringCache"
      | "stop",
  ) => {
    toMain(mainClient.browser.popup.act.call({ act: action, targetId }));
  };
  const allowSound = () => {
    toMain(mainClient.browser.allowPageSound.call({ targetId }));
  };
  const state = () => current()?.state;
  return {
    allowSound,
    canGoBack: () => state()?.canGoBack ?? false,
    canGoForward: () => state()?.canGoForward ?? false,
    capture: () =>
      mainClient.browser.popup.capture.call({ targetId }).catch(() => {
        // No picture: the cover stays blank until the view comes back.
        return null;
      }),
    clearHistory: () => {
      act("clearHistory");
    },
    // A popup's history is its own, and stays with it.
    leaveHistory: () => Promise.resolve(),
    favicons: () => state()?.favicons ?? [],
    find: (text, options) => {
      toMain(
        mainClient.browser.popup.find.call({ ...options, targetId, text }),
      );
    },
    isLoading: () => state()?.loading ?? false,
    loadStage: () => current()?.load.stage ?? "idle",
    load: async (url) => {
      allowSound();
      await mainClient.browser.popup.load.call({ targetId, url });
    },
    on: (event, listener) => {
      const popup = current();
      if (!popup) {
        return () => undefined;
      }
      const set = popup.listeners.get(event) ?? new Set();
      popup.listeners.set(event, set);
      const held = listener as (event: never) => void;
      set.add(held);
      return () => {
        set.delete(held);
      };
    },
    openDevTools: () => {
      act("devTools");
    },
    print: () => {
      const page = state();
      if (page) {
        printPage(page.webContentsId);
      }
    },
    reload: ({ byItself = false, ignoreCache = false } = {}) => {
      if (!byItself) {
        allowSound();
      }
      act(ignoreCache ? "reloadIgnoringCache" : "reload");
    },
    run: (code) => mainClient.browser.popup.run.call({ code, targetId }),
    // What the window sends a guest is for a local page, which no popup is.
    send: () => undefined,
    setZoom: (factor) => {
      toMain(mainClient.browser.popup.setZoom.call({ factor, targetId }));
    },
    step: (direction) => {
      const can =
        direction === "back"
          ? (state()?.canGoBack ?? false)
          : (state()?.canGoForward ?? false);
      if (can) {
        allowSound();
        act(direction);
      }
      return can;
    },
    stop: () => {
      act("stop");
    },
    stopFind: (action) => {
      toMain(mainClient.browser.popup.stopFind.call({ action, targetId }));
    },
    targetId,
    title: () => state()?.title ?? "",
    url: () => state()?.url ?? "",
    get webContentsId() {
      return state()?.webContentsId ?? -1;
    },
    zoom: () => state()?.zoom ?? 1,
  };
}

function replaceAll() {
  for (const popup of popups.values()) {
    place(popup);
  }
}

/**
 * Hears what each popup's page does, and watches the window's own floating
 * layers come and go over the slots. Call once at startup, beside the
 * `<webview>` pool; returns the way to stop.
 */
export function initPopupPool(listeners: PopupListeners): () => void {
  heardBy = listeners;
  const controller = new AbortController();
  const { signal } = controller;
  // Floating layers are portalled into the body or into the zoomed tree, so
  // the whole document is watched, read once a frame at most and only while
  // a slot shows a popup.
  let frame: null | number = null;
  const placeSoon = () => {
    if (frame !== null || ![...popups.values()].some((popup) => popup.shown)) {
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = null;
      replaceAll();
    });
  };
  const observer = new MutationObserver(placeSoon);
  observer.observe(document.body, { childList: true, subtree: true });
  // A layer that moves into place is measured again once it stands there.
  document.addEventListener("animationend", placeSoon, { signal });
  document.addEventListener("transitionend", placeSoon, { signal });

  async function run() {
    while (!controller.signal.aborted) {
      try {
        const subscription = await mainClient.browser.events.popupChanged.call(
          undefined,
          { signal },
        );
        for await (const { event, state, targetId } of subscription) {
          const popup = popups.get(targetId);
          if (!popup) {
            continue;
          }
          noteState(popup, state);
          if (event?.name === "focus" || event?.name === "blur") {
            hearPopupKeyboard(popup.element, event);
          } else if (event) {
            if (event.name === "did-start-navigation") {
              popup.load = nextLoad(popup.load, {
                isInPlace: event.detail.isInPlace,
                isMainFrame: event.detail.isMainFrame,
                type: event.name,
              });
            } else if (
              event.name === "did-navigate" ||
              event.name === "did-start-loading" ||
              event.name === "did-stop-loading" ||
              event.name === "dom-ready"
            ) {
              popup.load = nextLoad(popup.load, { type: event.name });
            }
            emit(popup, event.name, event.detail);
            if (event.name === "did-stop-loading" && popup.shown) {
              heardBy.onLoaded();
            }
          }
        }
      } catch (error) {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- aborts while the stream is awaited
        if (controller.signal.aborted) {
          return;
        }
        captureException(error);
      }
      await sleep(RECONNECT_DELAY_MS);
    }
  }
  void run();
  return () => {
    controller.abort();
    observer.disconnect();
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
  };
}
