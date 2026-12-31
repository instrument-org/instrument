import {
  PAGE_CAPTURE_CHANNEL,
  PAGE_CAPTURE_DEVICES_CHANNEL,
  PAGE_CAPTURE_PAUSE_CHANNEL,
  PAGE_CAPTURE_STOP_CHANNEL,
  PAGE_CHORD_TAKEN_CHANNEL,
  PAGE_CHORD_UNUSED_CHANNEL,
  PAGE_DIALOG_CHANNEL,
  PAGE_DRAWN_CHANNEL,
  PAGE_EDIT_CHANNEL,
  PAGE_EDGE_CHANNEL,
  PAGE_LAYER_CHANNEL,
  PAGE_LEAVING_CHANNEL,
  PAGE_PICTURE_IN_PICTURE_CHANNEL,
  PAGE_REMOTE_CHANNEL,
  type PageRemoteMessage,
} from "@/shared/browser-guest-channels";
import { osConventionsFor } from "@/shared/os-conventions";
/**
 * The preload of every browser guest, run in each frame of its page, frames
 * from other sites included. What it reports of a page (capture, a floating
 * video, entries, a `prompt`) it reports from every frame, since an embedded
 * player, call or editor does the same as the page; what belongs to the page
 * as a whole (where it is going, Escape, a guide's
 * `window.instrument.guide`, see `guide.ts`) runs in the main frame alone
 * (`isMainFrame`). On a local page it hands the window the keys the
 * page had no use for, and takes the keys the window drives it with.
 */
import { contextBridge, ipcRenderer } from "electron";

import { watchEntries } from "./entries";
import { offerGuide } from "./guide";
import { reportPlayer } from "./now-playing";
import { sizeWindowAsPage } from "./outer-size";
import { reportScriptOpens } from "./script-opens";

/** Whether this frame is the page's own, not one embedded in it. */
const isMainFrame = window === window.top;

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

/** What the window asks of a frame's capture, answered in the page's world. */
interface CaptureCommands {
  pause: (paused: boolean) => void;
  pickDevices: (devices: { audio?: string; video?: string }) => void;
  stop: (what: "devices" | "screen") => void;
}

/**
 * Tells main what the page is capturing, which no Electron event says: the
 * page's `getUserMedia` and `getDisplayMedia` and its tracks' `stop` and
 * `clone` are wrapped in the page's own world before its first script, and
 * report each change through a function only the wrapper is handed. Main's
 * Stop goes back through the commands the wrapper gives in return, and ends
 * the device tracks, or with "screen" the shared screen's, as though the
 * source went away; so do Pause, which turns the device tracks off without
 * ending them, and the devices the person picked for the site, which replace
 * a default device the page did not choose itself.
 */
function reportCapture() {
  if (!/^https?:$/.test(location.protocol)) {
    return;
  }
  let commands: CaptureCommands | undefined;
  ipcRenderer.on(PAGE_CAPTURE_STOP_CHANNEL, (_event, what: unknown) => {
    commands?.stop(what === "screen" ? "screen" : "devices");
  });
  ipcRenderer.on(PAGE_CAPTURE_PAUSE_CHANNEL, (_event, paused: unknown) => {
    commands?.pause(paused === true);
  });
  ipcRenderer.on(PAGE_CAPTURE_DEVICES_CHANNEL, (_event, devices: unknown) => {
    if (typeof devices !== "string") {
      return;
    }
    try {
      commands?.pickDevices(
        // Cast: main writes this JSON (`sendDevices`).
        JSON.parse(devices) as { audio?: string; video?: string },
      );
    } catch {
      commands?.pickDevices({});
    }
  });
  const report = (kinds: string, answered: string) => {
    ipcRenderer.send(PAGE_CAPTURE_CHANNEL, kinds, answered);
  };
  const take = (given: CaptureCommands) => {
    commands = given;
  };
  try {
    contextBridge.executeInMainWorld({
      args: [report, take],
      func: watchCaptureInPage,
    });
  } catch {
    // A page with no main world to run in has no tracks to watch either.
  }
}

/**
 * Runs in the page's world, so everything it uses is its own. It is handed
 * functions rather than sent events, which the page could send as well.
 */
function watchCaptureInPage(
  report: (kinds: string, answered: string) => void,
  take: (commands: CaptureCommands) => void,
) {
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (!devices || typeof devices.getUserMedia !== "function") {
    return;
  }
  const live = new Set<MediaStreamTrack>();
  /** The live tracks that share a screen or window, by what was shared. */
  const shared = new WeakMap<MediaStreamTrack, "screen" | "window">();
  let told = "";
  /** The devices of requests that were let through and have opened or failed, not yet reported. */
  let answered: string[] = [];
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
    if (kinds !== told || answered.length > 0) {
      told = kinds;
      report(kinds, answered.join(","));
      answered = [];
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
  const devicesProto = MediaDevices.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- kept to call on the page's devices with `.call`, past the wrapper
  const nativeGetUserMedia = devicesProto.getUserMedia;
  /**
   * Opens devices, and notes that the request main let through for them is
   * answered. A request that fails for any reason but the device itself
   * never reached main.
   */
  const open = async (
    from: MediaDevices,
    constraints: MediaStreamConstraints | undefined,
  ) => {
    const asked = (["audio", "video"] as const).filter(
      (kind) => constraints?.[kind],
    );
    try {
      const stream = await nativeGetUserMedia.call(from, constraints);
      answered.push(...asked);
      return stream;
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "NotReadableError" || error.name === "AbortError")
      ) {
        answered.push(...asked);
        tell();
      }
      throw error;
    }
  };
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
      const swap = await open(devices, {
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
  devicesProto.getUserMedia = async function getUserMedia(
    this: MediaDevices,
    constraints,
  ) {
    const stream = await open(this, constraints);
    await swapToPicked(stream, constraints).catch(() => undefined);
    stream.getTracks().forEach(watch);
    tell();
    return stream;
  };
  if (typeof devices.getDisplayMedia === "function") {
    // oxlint-disable-next-line typescript/unbound-method -- kept to call on the page's devices with `.call`, past the wrapper
    const nativeGetDisplayMedia = devicesProto.getDisplayMedia;
    devicesProto.getDisplayMedia = async function getDisplayMedia(
      this: MediaDevices,
      options,
    ) {
      const stream = await nativeGetDisplayMedia.call(this, options);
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
  take({
    pause: (next) => {
      paused = next;
      for (const track of live) {
        if (!shared.has(track)) {
          track.enabled = !paused;
        }
      }
    },
    pickDevices: (next) => {
      picked = next;
    },
    stop: (what) => {
      for (const track of live) {
        if (shared.has(track) === (what === "screen")) {
          stop.call(track);
          live.delete(track);
          track.dispatchEvent(new Event("ended"));
        }
      }
      tell();
    },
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

/**
 * Tells the window when the page has drawn its first text or picture, which
 * no Electron event says: a page can commit, and even finish loading, with
 * nothing to see yet.
 */
function reportFirstDraw() {
  const observer = new PerformanceObserver((list) => {
    if (list.getEntriesByName("first-contentful-paint").length > 0) {
      observer.disconnect();
      ipcRenderer.sendToHost(PAGE_DRAWN_CHANNEL);
    }
  });
  observer.observe({ buffered: true, type: "paint" });
}

/**
 * How long the page has to change after a chord it swallowed before it
 * counts as unused: an editor's bold shows within the frame.
 */
const UNUSED_CHORD_WAIT_MS = 100;

/**
 * Tells main when the page swallowed a Command or Control chord pressed
 * outside anything typed in, with no text selected, and nothing on the page
 * changed in the moment after: the page has a handler for the chord and no
 * use for it there, as Notion keeps ⌘B everywhere. Main runs the window's
 * chord for it where that chord's row says so (`unused-page-chords.ts`).
 * Whether the page swallowed it is read once the key has been through every
 * listener, so a page stopping it from reaching others hides nothing. A
 * change inside a shadow root goes unseen.
 */
function reportUnusedChords() {
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !event.isTrusted ||
        event.repeat ||
        event.isComposing ||
        !event[osConventionsFor(process.platform).commandKey] ||
        isTyping(event.composedPath()[0] ?? null) ||
        !(document.getSelection()?.isCollapsed ?? true)
      ) {
        return;
      }
      let changed = false;
      const observer = new MutationObserver(() => {
        changed = true;
      });
      observer.observe(document, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      setTimeout(() => {
        observer.disconnect();
        if (event.defaultPrevented && !changed) {
          ipcRenderer.send(PAGE_CHORD_UNUSED_CHANNEL, event.code);
        }
      }, UNUSED_CHORD_WAIT_MS);
    },
    { capture: true },
  );
}

/**
 * Tells main when the page took a Command or Control chord for itself, which
 * the Command Menu's chord waits on (`command-menu-in-page.ts`). With text
 * selected the chord acts on the text, as a link does, and is not reported.
 */
function reportTakenChords() {
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !event.isTrusted ||
        event.repeat ||
        event.isComposing ||
        !event[osConventionsFor(process.platform).commandKey] ||
        !(document.getSelection()?.isCollapsed ?? true)
      ) {
        return;
      }
      // Read once every listener has had the key.
      setTimeout(() => {
        if (event.defaultPrevented) {
          ipcRenderer.send(PAGE_CHORD_TAKEN_CHANNEL, event.code);
        }
      }, 0);
    },
    { capture: true },
  );
}

/**
 * Has a page that has not been let have the location read `prompt` from
 * `navigator.permissions`, as in Chrome, where Electron can only say
 * `denied`: a site that looks first would tell the person they blocked it,
 * and never ask. One the person did block reads `prompt` too, and learns
 * otherwise when it asks.
 */
function sayLocationCanBeAsked() {
  try {
    contextBridge.executeInMainWorld({ func: askableLocationInPage });
  } catch {
    // A page with no main world to run in reads no permissions either.
  }
}

/** Runs in the page's world, so everything it uses is its own. */
function askableLocationInPage() {
  if (!isSecureContext || typeof PermissionStatus !== "function") {
    return;
  }
  const proto = PermissionStatus.prototype;
  const state = Object.getOwnPropertyDescriptor(proto, "state");
  // oxlint-disable-next-line typescript/unbound-method -- kept to call on each status with `Reflect.apply`, past the wrapper
  const name = Object.getOwnPropertyDescriptor(proto, "name")?.get;
  if (!state?.get || !name) {
    return;
  }
  Object.defineProperty(proto, "state", {
    ...state,
    // A proxy, so the getter still reads as the browser's own.
    // oxlint-disable-next-line typescript/unbound-method -- kept to call on each status with `Reflect.apply`, past the wrapper
    get: new Proxy(state.get, {
      apply: (native, status, args) => {
        const said: unknown = Reflect.apply(native, status, args);
        return said === "denied" &&
          Reflect.apply(name, status, []) === "geolocation"
          ? "prompt"
          : said;
      },
    }),
  });
}

sizeWindowAsPage();
reportScriptOpens();
reportCapture();
sayLocationCanBeAsked();
reportEdits();
reportPictureInPicture();
reportPlayer();
handDialogsToWindow();
if (isMainFrame) {
  handKeysToWindow();
  reportUnusedChords();
  reportTakenChords();
  reportFirstDraw();
  offerGuide();
}
