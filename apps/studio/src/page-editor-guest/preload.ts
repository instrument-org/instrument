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
  PAGE_LEAVING_CHANNEL,
  PAGE_PICTURE_IN_PICTURE_ASK_CHANNEL,
  PAGE_PICTURE_IN_PICTURE_CHANNEL,
  PAGE_THUMB_CHANNEL,
} from "@/shared/page-editor-channels";
import { type PageEditorGuestMessage } from "@/shared/page-editor-messages";
/**
 * The preload of every browser guest. On every page it hands the mouse's
 * thumb buttons to the window, and on a local page an Escape it had no use
 * for. Otherwise it does nothing unless the guest is showing a page's file
 * being edited in place, and on a site it does not even
 * ask: the question is one synchronous message to the main process, made
 * before the page's first script so the editor can watch the page build
 * itself (see `editor/observer.ts`).
 *
 * The editor runs here, in the preload's isolated world: it reads and
 * changes the page's DOM, and the page's scripts cannot see it, call it, or
 * reach the channel it talks to the window on.
 */
import { contextBridge, ipcRenderer, webFrame } from "electron";

import { type PageEditorBoot, type PageEditorBridge } from "./bridge";
import { installObserver } from "./editor/observer";
import { watchEntries } from "./entries";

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
 * On a Mac the thumb buttons reach a page as mouse events, and Chromium steps
 * the guest's own history on the release unless the page consumes it; the
 * window decides instead, since back from a page's first entry is the tab's
 * back. Taken on the way down, before the page's own listeners, and on every
 * phase of the press, so neither Chromium nor a handler under the pointer
 * acts on it. Elsewhere the buttons arrive through the main process.
 */
function handThumbsToWindow() {
  if (process.platform !== "darwin") {
    return;
  }
  window.addEventListener("mousedown", swallow, { capture: true });
  window.addEventListener("auxclick", swallow, { capture: true });
  window.addEventListener(
    "mouseup",
    (event) => {
      if (!isThumb(event)) {
        return;
      }
      swallow(event);
      ipcRenderer.sendToHost(
        PAGE_THUMB_CHANNEL,
        event.button === 3 ? "back" : "forward",
      );
    },
    { capture: true },
  );
}

/**
 * On a local page, hands the window an Escape the page had no use for:
 * pressed alone and fresh rather than held, outside anything typed in, not
 * answered by the page's own scripts, and with nothing of the page's open.
 * Whether the page answered it is read after the press is dispatched.
 */
function handKeysToWindow() {
  if (location.protocol !== "file:") {
    return;
  }
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key !== "Escape" ||
        !event.isTrusted ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        isTyping(event.target) ||
        hasLayer()
      ) {
        return;
      }
      setTimeout(() => {
        if (!event.defaultPrevented) {
          ipcRenderer.sendToHost(PAGE_EDGE_CHANNEL, "escape");
        }
      });
    },
    { capture: true },
  );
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

/** Whether a press is typing: in a field, a menu of options, or editable text. */
function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select") !== null)
  );
}

/** Whether a press is one of the mouse's thumb buttons, back or forward. */
function isThumb(event: MouseEvent) {
  return event.button === 3 || event.button === 4;
}

/** A message to the window, on the channel the page's scripts cannot reach. */
function send(message: PageEditorGuestMessage) {
  ipcRenderer.sendToHost(PAGE_EDITOR_CHANNEL, message);
}

/** Keeps a thumb press from the page and from Chromium's own history step. */
function swallow(event: MouseEvent) {
  if (isThumb(event)) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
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
 * the page's help). Also tells main where the page is going as each
 * navigation starts, which main needs when the page's `beforeunload` holds
 * the navigation up, since Electron says only that one was held. The page's
 * `navigate` events reach a listener here as well as its own; its steps
 * through history ask first, so only those are replaced in its world.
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
      args: [prompt, leaving],
      func: replaceDialogsInPage,
    });
  } catch {
    // A page with no main world to run in has no script to ask anything.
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
  leaving: (url: string, kind: string, steps: number) => void,
) {
  const text = (value: unknown) =>
    // oxlint-disable-next-line no-base-to-string -- the page's message is whatever it passed, made text the way the browser's own dialog makes it
    value === undefined ? "" : String(value);
  window.prompt = function prompt(message?: unknown, defaultValue?: unknown) {
    const answer = ask(text(message), text(defaultValue));
    return typeof answer === "string" ? answer : null;
  };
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
 * Tells main that something was entered into the page (`watchEntries`). Main
 * keeps such a page from being unloaded out of sight, since what was entered
 * would be lost.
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
 * Tells main when a video of the page goes into or out of its own floating
 * window, which no Electron event says. The page's `enterpictureinpicture`
 * and `leavepictureinpicture` reach the document on the way down, so a
 * listener here hears a video anywhere in the page's own tree; one inside a
 * shadow root or a frame below the main one is not heard. And asks main
 * before a video of the main frame floats (`mayFloatVideo`), refusing the
 * page as a browser refuses one with no user gesture when main says no.
 */
function reportPictureInPicture() {
  const mayFloat = () => {
    try {
      // oxlint-disable-next-line no-restricted-properties -- the page's request has to be answered before its promise settles, while the person's click still counts as one
      return ipcRenderer.sendSync(PAGE_PICTURE_IN_PICTURE_ASK_CHANNEL) === true;
    } catch {
      return false;
    }
  };
  try {
    contextBridge.executeInMainWorld({
      args: [mayFloat],
      func: guardPictureInPictureInPage,
    });
  } catch {
    // A page with no main world to run in has no video to float either.
  }
  const tell = () => {
    ipcRenderer.send(
      PAGE_PICTURE_IN_PICTURE_CHANNEL,
      document.pictureInPictureElement !== null,
    );
  };
  document.addEventListener("enterpictureinpicture", tell, { capture: true });
  document.addEventListener("leavepictureinpicture", tell, { capture: true });
}

/** Runs in the page's world, so everything it uses is its own. */
function guardPictureInPictureInPage(mayFloat: () => boolean) {
  const video = window.HTMLVideoElement?.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- the browser's own, called on each video with `call`
  const request = video?.requestPictureInPicture;
  if (!video || typeof request !== "function") {
    return;
  }
  video.requestPictureInPicture = function requestPictureInPicture(
    this: HTMLVideoElement,
  ) {
    if (!mayFloat()) {
      return Promise.reject(
        new DOMException(
          "Must be handling a user gesture if there isn't already an element in Picture-in-Picture.",
          "NotAllowedError",
        ),
      );
    }
    return request.call(this);
  };
}

handThumbsToWindow();
handKeysToWindow();
reportCapture();
reportEdits();
reportPictureInPicture();
handDialogsToWindow();
boot();
