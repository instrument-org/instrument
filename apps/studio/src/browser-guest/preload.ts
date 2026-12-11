import {
  PAGE_CAPTURE_CHANNEL,
  PAGE_CAPTURE_DEVICES_CHANNEL,
  PAGE_CAPTURE_PAUSE_CHANNEL,
  PAGE_CAPTURE_STOP_CHANNEL,
  PAGE_DIALOG_CHANNEL,
  PAGE_EDIT_CHANNEL,
  PAGE_EDITOR_BOOT_CHANNEL,
  PAGE_EDGE_CHANNEL,
  PAGE_EDITOR_CHANNEL,
  PAGE_LAYER_CHANNEL,
  PAGE_LEAVING_CHANNEL,
  PAGE_PICTURE_IN_PICTURE_CHANNEL,
  PAGE_REMOTE_CHANNEL,
  type PageRemoteMessage,
} from "@/shared/page-editor-channels";
import { type PageEditorGuestMessage } from "@/shared/page-editor-messages";
/**
 * The preload of every browser guest, run in each frame of its page, frames
 * from other sites included. What it reports of a page (capture, a floating
 * video, entries, a `prompt`) it reports from every frame, since an embedded
 * player, call or editor does the same as the page; what belongs to the page
 * as a whole (where it is going, Escape, the editor, a guide's
 * `window.instrument.guide`, see `guide.ts`) runs in the main frame alone
 * (`isMainFrame`). On a local page it hands the window the keys the
 * page had no use for, and takes the keys the window drives it with.
 * Otherwise it does nothing unless the guest is showing a page's file being
 * edited in place, and on a site it does not even ask:
 * the question is one synchronous message to the main process, made before
 * the page's first script so the editor can watch the page build itself (see
 * `editor/observer.ts`).
 *
 * The editor runs here, in the preload's isolated world: it reads and
 * changes the page's DOM, and the page's scripts cannot see it, call it, or
 * reach the channel it talks to the window on.
 */
import { contextBridge, ipcRenderer, webFrame } from "electron";

import { type PageEditorBoot, type PageEditorBridge } from "./editor/bridge";
import { installObserver } from "./editor/observer";
import { watchEntries } from "./entries";
import { offerGuide } from "./guide";
import { sizeWindowAsPage } from "./outer-size";

/** Whether this frame is the page's own, not one embedded in it. */
const isMainFrame = window === window.top;

/** The world this preload runs in, which Electron's context isolation keeps apart from the page's. */
const ISOLATED_WORLD = 999;

type Boot = PageEditorBoot | { error: string };

function boot() {
  if (/^(?:https?|about|chrome|devtools):$/.test(location.protocol)) {
    return;
  }
  let answer: Boot | null = null;
  try {
    // oxlint-disable-next-line no-restricted-properties -- asked before the page's first script, so the editor watches the page build itself
    answer = ipcRenderer.sendSync(PAGE_EDITOR_BOOT_CHANNEL) as Boot | null;
  } catch {
    return;
  }
  if (!answer) {
    return;
  }
  if ("error" in answer) {
    send({ kind: "error", message: answer.error, type: "status" });
    return;
  }
  const bridge: PageEditorBridge = {
    boot: answer,
    listen: (handler) => {
      // The window is the only sender on this channel: a guest's embedder.
      ipcRenderer.on(
        PAGE_EDITOR_CHANNEL,
        (_event, message: Parameters<typeof handler>[0]) => {
          handler(message);
        },
      );
    },
    send,
  };
  window.__instrumentPageEditor = bridge;
  // Now, before the page's first script, so every node the page's scripts
  // add or change is seen being added or changed.
  installObserver();
  // The bundle is an IIFE that reads the bridge above. It runs in this world,
  // never the page's, once there is a document for its libraries to look at,
  // and as a script the app injects rather than text turned into code, so a
  // page's own Content-Security-Policy has no say in it.
  const { bundle } = answer;
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      webFrame
        .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: bundle }])
        .catch((error: unknown) => {
          send({
            kind: "error",
            message: `The editor could not start: ${error instanceof Error ? error.message : String(error)}`,
            type: "status",
          });
        });
    },
    { once: true },
  );
}

/**
 * On a local page, hands the window the keys the page had no use for, and
 * takes the window's keys while the keyboard stays beside the page:
 *
 * - An up or down arrow pressed alone and fresh rather than held, outside
 *   anything typed in, not answered by the page's own scripts, and with
 *   nothing the press would scroll able to go further that way. Whether it
 *   could scroll is read before the press is dispatched, and whether the
 *   page answered it after.
 * - Escape, the same way, pressed with nothing of the page's open.
 * - Whether something of the page's is open, each time that changes.
 */
function handKeysToWindow() {
  if (location.protocol !== "file:") {
    return;
  }
  // Where Chromium scrolls from when nothing is focused: the last place the
  // pointer went down.
  let pressedAt: Element | null = null;
  window.addEventListener(
    "pointerdown",
    (event) => {
      pressedAt = event.target instanceof Element ? event.target : null;
    },
    { capture: true },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      const edge =
        event.key === "ArrowUp"
          ? "up"
          : event.key === "ArrowDown"
            ? "down"
            : event.key === "Escape"
              ? "escape"
              : null;
      if (
        !edge ||
        !event.isTrusted ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        isTyping(event.target)
      ) {
        return;
      }
      if (edge === "escape" ? hasLayer() : canScrollFrom(scrollStart(), edge)) {
        return;
      }
      setTimeout(() => {
        if (!event.defaultPrevented) {
          ipcRenderer.sendToHost(PAGE_EDGE_CHANNEL, edge);
        }
      });
    },
    { capture: true },
  );
  function scrollStart() {
    const focused = document.activeElement;
    return focused &&
      focused !== document.body &&
      focused !== document.documentElement
      ? focused
      : pressedAt?.isConnected
        ? pressedAt
        : null;
  }
  ipcRenderer.on(PAGE_REMOTE_CHANNEL, (_event, message: PageRemoteMessage) => {
    if (message.type === "key") {
      // Where the page's own key would land. Built here, so the page sees an
      // untrusted event, the way a page sees any key a script sent it.
      const target = document.activeElement ?? document.body;
      const init = {
        bubbles: true,
        cancelable: true,
        code: message.key,
        composed: true,
        key: message.key,
      };
      target.dispatchEvent(new KeyboardEvent("keydown", init));
      target.dispatchEvent(new KeyboardEvent("keyup", init));
      return;
    }
    if (message.type === "scroll") {
      scrollByScreen(scrollStart(), message.by);
      return;
    }
    closeLayer();
  });
  let layered = false;
  const tellLayer = () => {
    const now = hasLayer();
    if (now !== layered) {
      layered = now;
      ipcRenderer.sendToHost(PAGE_LAYER_CHANNEL, now);
    }
  };
  document.addEventListener("fullscreenchange", tellLayer);
  document.addEventListener("toggle", tellLayer, { capture: true });
  new MutationObserver(tellLayer).observe(document, {
    attributeFilter: ["open"],
    subtree: true,
  });
}

/** What of the page's is open over it, which Escape would close: full screen, a modal dialog, or a popover. */
function topLayer(): Element | null {
  return (
    document.fullscreenElement ??
    [...document.querySelectorAll("dialog:modal, :popover-open")].at(-1) ??
    null
  );
}

function hasLayer() {
  return topLayer() !== null;
}

/**
 * Closes what of the page's is open, as Escape would: a dialog hears its
 * `cancel` first and may keep itself open.
 */
function closeLayer() {
  const layer = topLayer();
  if (!layer) {
    return;
  }
  if (layer === document.fullscreenElement) {
    void document.exitFullscreen();
    return;
  }
  if (layer instanceof HTMLDialogElement) {
    if (layer.dispatchEvent(new Event("cancel", { cancelable: true }))) {
      layer.close();
    }
    return;
  }
  if (layer instanceof HTMLElement) {
    layer.hidePopover();
  }
}

/** Scrolls what an arrow would by most of a screen, the way Space pages. */
function scrollByScreen(from: Element | null, by: -1 | 1) {
  const direction = by === 1 ? "down" : "up";
  const root = document.scrollingElement ?? document.documentElement;
  for (let at = from; at && at !== root; at = at.parentElement) {
    if (at !== document.body && isScroller(at) && hasRoomIn(at, direction)) {
      at.scrollBy({ behavior: "smooth", top: by * at.clientHeight * 0.85 });
      return;
    }
  }
  if (!topLayer()) {
    window.scrollBy({
      behavior: "smooth",
      top: by * window.innerHeight * 0.85,
    });
  }
}

function isScroller(element: Element) {
  return /^(?:auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY);
}

function hasRoomIn(element: Element, direction: "down" | "up") {
  return hasRoom(
    element.scrollTop,
    element.clientHeight,
    element.scrollHeight,
    direction,
  );
}

/** Whether a press is typing: in a field, a menu of options, or editable text. */
function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select") !== null)
  );
}

/**
 * Whether anything from `from` up to the page itself can still scroll that
 * way, which is where Chromium's arrow scroll looks, passing to the box
 * around one that has reached its end.
 */
function canScrollFrom(from: Element | null, direction: "down" | "up") {
  const root = document.scrollingElement ?? document.documentElement;
  for (let at = from; at && at !== root; at = at.parentElement) {
    if (at === document.body) {
      continue;
    }
    if (isScroller(at) && hasRoomIn(at, direction)) {
      return true;
    }
  }
  // The page itself, unless something of the page's is open over it, which
  // keeps the keys from what is behind, or it hides its overflow: `html`'s,
  // or the body's where `html` leaves it to the body.
  if (hasLayer()) {
    return false;
  }
  const htmlOverflow = getComputedStyle(document.documentElement).overflowY;
  const overflow =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- null until the parser reaches <body>
    htmlOverflow === "visible" && document.body
      ? getComputedStyle(document.body).overflowY
      : htmlOverflow;
  return (
    overflow !== "hidden" &&
    overflow !== "clip" &&
    hasRoom(window.scrollY, window.innerHeight, root.scrollHeight, direction)
  );
}

function hasRoom(
  top: number,
  height: number,
  scrollHeight: number,
  direction: "down" | "up",
) {
  return direction === "up" ? top > 0.5 : top + height < scrollHeight - 0.5;
}

/** A message to the window, on the channel the page's scripts cannot reach. */
function send(message: PageEditorGuestMessage) {
  ipcRenderer.sendToHost(PAGE_EDITOR_CHANNEL, message);
}

/** The DOM events between the page's world and this one: what the page captures, and the window's Stop, Pause and picked devices. */
const CAPTURE_EVENTS = {
  devices: "instrument-page-capture-devices",
  pause: "instrument-page-capture-pause",
  report: "instrument-page-capture",
  stop: "instrument-page-capture-stop",
};

/**
 * Tells main what the page is capturing, which no Electron event says: the
 * page's `getUserMedia` and `getDisplayMedia` and its tracks' `stop` and
 * `clone` are wrapped in the page's own world before its first script, and
 * each change goes out as a DOM event this world hears, with only a string on
 * it (an object would not cross between the worlds). Main's Stop comes back
 * the same way, and ends the device tracks, or with "screen" the shared
 * screen's, as though the source went away; so do Pause, which turns the
 * device tracks off without ending them, and the devices the person picked
 * for the site, which replace a default device the page did not choose itself.
 */
function reportCapture() {
  if (!/^https?:$/.test(location.protocol)) {
    return;
  }
  document.addEventListener(CAPTURE_EVENTS.report, (event) => {
    if (event instanceof CustomEvent && typeof event.detail === "string") {
      ipcRenderer.send(PAGE_CAPTURE_CHANNEL, event.detail);
    }
  });
  const toPage = (name: string, detail = "") => {
    document.dispatchEvent(new CustomEvent(name, { detail }));
  };
  ipcRenderer.on(PAGE_CAPTURE_STOP_CHANNEL, (_event, what: unknown) => {
    toPage(CAPTURE_EVENTS.stop, what === "screen" ? "screen" : "");
  });
  ipcRenderer.on(PAGE_CAPTURE_PAUSE_CHANNEL, (_event, paused: unknown) => {
    toPage(CAPTURE_EVENTS.pause, paused === true ? "1" : "");
  });
  ipcRenderer.on(PAGE_CAPTURE_DEVICES_CHANNEL, (_event, devices: unknown) => {
    if (typeof devices === "string") {
      toPage(CAPTURE_EVENTS.devices, devices);
    }
  });
  try {
    contextBridge.executeInMainWorld({
      args: [CAPTURE_EVENTS],
      func: watchCaptureInPage,
    });
  } catch {
    // A page with no main world to run in has no tracks to watch either.
  }
}

/** Runs in the page's world, so everything it uses is its own. */
function watchCaptureInPage(names: {
  devices: string;
  pause: string;
  report: string;
  stop: string;
}) {
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (!devices || typeof devices.getUserMedia !== "function") {
    return;
  }
  const live = new Set<MediaStreamTrack>();
  /** The live tracks that share a screen or window, by what was shared. */
  const shared = new WeakMap<MediaStreamTrack, "screen" | "window">();
  let told = "";
  const tell = () => {
    let audio = false;
    let video = false;
    let sharing: "" | "screen" | "window" = "";
    for (const track of live) {
      const surface = shared.get(track);
      if (track.readyState !== "live") {
        live.delete(track);
      } else if (surface) {
        sharing = sharing === "screen" ? sharing : surface;
      } else if (track.kind === "audio") {
        audio = true;
      } else {
        video = true;
      }
    }
    const kinds = [audio && "audio", video && "video", sharing]
      .filter(Boolean)
      .join(",");
    if (kinds !== told) {
      told = kinds;
      document.dispatchEvent(new CustomEvent(names.report, { detail: kinds }));
    }
  };
  let paused = false;
  /** The devices picked for the site, by name, as main last said. */
  let picked: { audio?: string; video?: string } = {};
  const watch = (track: MediaStreamTrack) => {
    live.add(track);
    track.addEventListener("ended", tell);
    if (paused && !shared.has(track)) {
      track.enabled = false;
    }
  };
  /** Watches a track that shares a screen or window. */
  const watchShared = (
    track: MediaStreamTrack,
    surface: "screen" | "window",
  ) => {
    shared.set(track, surface);
    watch(track);
  };
  const getUserMedia = devices.getUserMedia.bind(devices);
  const enumerate = devices.enumerateDevices.bind(devices);
  /**
   * Swaps a track the page left to the default device for the one picked
   * for the site, in place in the stream it was handed, so the page's first
   * picture and sound come from the device the person chose.
   */
  const swapToPicked = async (
    stream: MediaStream,
    constraints: MediaStreamConstraints | undefined,
  ) => {
    for (const kind of ["audio", "video"] as const) {
      const asked = constraints?.[kind];
      const name = picked[kind];
      const track = stream.getTracks().find((each) => each.kind === kind);
      if (
        !asked ||
        !name ||
        !track ||
        track.label === name ||
        (typeof asked === "object" && asked.deviceId !== undefined)
      ) {
        continue;
      }
      const device = (await enumerate()).find(
        (each) => each.kind === `${kind}input` && each.label === name,
      );
      if (!device) {
        continue;
      }
      const swap = await getUserMedia({
        [kind]: {
          ...(typeof asked === "object" ? asked : {}),
          deviceId: { exact: device.deviceId },
        },
      }).catch(() => null);
      const fresh = swap?.getTracks()[0];
      if (!fresh) {
        continue;
      }
      stream.removeTrack(track);
      stop.call(track);
      live.delete(track);
      stream.addTrack(fresh);
    }
  };
  devices.getUserMedia = async (constraints) => {
    const stream = await getUserMedia(constraints);
    await swapToPicked(stream, constraints).catch(() => undefined);
    stream.getTracks().forEach(watch);
    tell();
    return stream;
  };
  if (typeof devices.getDisplayMedia === "function") {
    const getDisplayMedia = devices.getDisplayMedia.bind(devices);
    devices.getDisplayMedia = async (options) => {
      const stream = await getDisplayMedia(options);
      // A whole screen says "monitor"; a window, or a tab, is one window.
      const surface =
        stream.getVideoTracks()[0]?.getSettings().displaySurface === "monitor"
          ? "screen"
          : "window";
      for (const track of stream.getTracks()) {
        watchShared(track, surface);
      }
      tell();
      return stream;
    };
  }
  const trackProto = MediaStreamTrack.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- kept to call on each track with `.call`, past the wrapper
  const stop = trackProto.stop;
  trackProto.stop = function (this: MediaStreamTrack) {
    stop.call(this);
    if (live.delete(this)) {
      tell();
    }
  };
  // oxlint-disable-next-line typescript/unbound-method -- kept to call on each track with `.call`, past the wrapper
  const cloneTrack = trackProto.clone;
  trackProto.clone = function (this: MediaStreamTrack) {
    const copy = cloneTrack.call(this);
    const surface = shared.get(this);
    if (live.has(this)) {
      if (surface) {
        watchShared(copy, surface);
      } else {
        watch(copy);
      }
    }
    return copy;
  };
  // oxlint-disable-next-line typescript/unbound-method -- kept to call on each stream with `.call`, past the wrapper
  const cloneStream = MediaStream.prototype.clone;
  MediaStream.prototype.clone = function (this: MediaStream) {
    const copy = cloneStream.call(this);
    const tracks = this.getTracks();
    copy.getTracks().forEach((track, index) => {
      const from = tracks[index];
      const surface = from && shared.get(from);
      if (from && live.has(from)) {
        if (surface) {
          watchShared(track, surface);
        } else {
          watch(track);
        }
      }
    });
    return copy;
  };
  document.addEventListener(names.devices, (event) => {
    if (event instanceof CustomEvent && typeof event.detail === "string") {
      try {
        picked = JSON.parse(event.detail) as typeof picked;
      } catch {
        picked = {};
      }
    }
  });
  document.addEventListener(names.pause, (event) => {
    paused = event instanceof CustomEvent && event.detail === "1";
    for (const track of live) {
      if (!shared.has(track)) {
        track.enabled = !paused;
      }
    }
  });
  document.addEventListener(names.stop, (event) => {
    const screen = event instanceof CustomEvent && event.detail === "screen";
    for (const track of live) {
      if (shared.has(track) === screen) {
        stop.call(track);
        live.delete(track);
        track.dispatchEvent(new Event("ended"));
      }
    }
    tell();
  });
}

/**
 * Stands in for the page's `prompt`, which Electron refuses outright, with
 * one synchronous question to main, which the tab shows over its page and an
 * agent at work in it can answer (`alert` and `confirm` reach main without
 * the page's help). In the main frame it also tells main where the page is
 * going as each navigation starts, which main needs when the page's
 * `beforeunload` holds the navigation up, since Electron says only that one
 * was held. The page's `navigate` events reach a listener here as well as its
 * own; its steps through history ask first, so only those are replaced in its
 * world.
 */
function handDialogsToWindow() {
  const prompt = (message: string, defaultValue: string) => {
    try {
      // oxlint-disable-next-line no-restricted-properties -- a page's dialog blocks its script until it is answered, as the browser's own does
      return ipcRenderer.sendSync(
        PAGE_DIALOG_CHANNEL,
        "prompt",
        message,
        defaultValue,
      ) as unknown;
    } catch {
      return null;
    }
  };
  const leaving = (url: string, kind: string, steps: number) => {
    ipcRenderer.send(PAGE_LEAVING_CHANNEL, url, kind, steps);
  };
  try {
    contextBridge.executeInMainWorld({
      args: [prompt, isMainFrame ? leaving : null],
      func: replaceDialogsInPage,
    });
  } catch {
    // A page with no main world to run in has no script to ask anything.
  }
  if (!isMainFrame) {
    return;
  }
  window.navigation.addEventListener("navigate", (event) => {
    if (event.hashChange) {
      return;
    }
    const from = window.navigation.currentEntry?.index ?? -1;
    const to = event.destination.index;
    leaving(
      event.destination.url,
      event.navigationType,
      event.navigationType === "traverse" && from !== -1 && to !== -1
        ? to - from
        : 0,
    );
  });
}

/** Runs in the page's world, so everything it uses is its own. */
function replaceDialogsInPage(
  ask: (message: string, defaultValue: string) => unknown,
  leaving: ((url: string, kind: string, steps: number) => void) | null,
) {
  const text = (value: unknown) =>
    // oxlint-disable-next-line no-base-to-string -- the page's message is whatever it passed, made text the way the browser's own dialog makes it
    value === undefined ? "" : String(value);
  window.prompt = function prompt(message?: unknown, defaultValue?: unknown) {
    const answer = ask(text(message), text(defaultValue));
    return typeof answer === "string" ? answer : null;
  };
  if (!leaving) {
    return;
  }
  // A traverse asks the page whether to leave before it fires `navigate`,
  // so the page's own steps through history say where they go as they ask.
  const history = window.history;
  const back = history.back.bind(history);
  const forward = history.forward.bind(history);
  const go = history.go.bind(history);
  history.back = () => {
    leaving("", "traverse", -1);
    back();
  };
  history.forward = () => {
    leaving("", "traverse", 1);
    forward();
  };
  history.go = (delta?: number) => {
    leaving("", delta ? "traverse" : "reload", delta ?? 0);
    go(delta);
  };
}

/**
 * Tells main that something was entered into the page or a frame of it
 * (`watchEntries`). Main keeps such a page from being unloaded out of sight,
 * since what was entered would be lost.
 */
function reportEdits() {
  if (/^(?:about|chrome|devtools):$/.test(location.protocol)) {
    return;
  }
  watchEntries(document, () => {
    ipcRenderer.send(PAGE_EDIT_CHANNEL);
  });
}

/**
 * Tells main when a video of the frame goes into or out of its own floating
 * window, which no Electron event says. The frame's `enterpictureinpicture`
 * and `leavepictureinpicture` reach the document on the way down, so a
 * listener here hears a video anywhere in the frame's own tree; one inside a
 * shadow root is not heard.
 */
function reportPictureInPicture() {
  const tell = () => {
    ipcRenderer.send(
      PAGE_PICTURE_IN_PICTURE_CHANNEL,
      document.pictureInPictureElement !== null,
    );
  };
  document.addEventListener("enterpictureinpicture", tell, { capture: true });
  document.addEventListener("leavepictureinpicture", tell, { capture: true });
}

sizeWindowAsPage();
reportCapture();
reportEdits();
reportPictureInPicture();
handDialogsToWindow();
if (isMainFrame) {
  handKeysToWindow();
  boot();
  offerGuide();
}
