import type { Protocol } from "devtools-protocol";

import { type BrowserConfig, type BrowserTargetId } from "../types";
import { watchBrowserEvents } from "./browser-events";

// How long a `Page.navigate` answer is held for the main frame's load before
// it is released anyway. Under agent-browser's 30s per-command timeout with
// margin; a page slower than this is better returned (the agent can `wait` or
// re-read) than left to trip that timeout.
export const NAVIGATE_HOLD_CAP_MS = 20_000;

/** A wait for the main frame's load, resolvable early by `cancel`. */
interface HeldNavigate {
  cancel: () => void;
  promise: Promise<void>;
}

/**
 * Tracks which frame is the main one and lets a navigate wait for its load.
 *
 * Electron answers `Page.navigate` the moment the load commits, before the
 * document has parsed, and agent-browser's `open` returns on that answer. So
 * the bridge holds the answer until the main frame's load, which this gate
 * reports from `Page.frameStoppedLoading`. Only the main frame counts: a
 * listing carries a dozen ad iframes, some still finishing the page being left
 * when the navigate is issued, and any one of them stopping would release the
 * hold onto a page whose `<title>` had not parsed. The main frame is the one
 * whose `Page.frameNavigated` carries no `parentId`; its id holds across
 * navigations.
 */
export function createMainFrameLoadGate() {
  let mainFrameId: string | undefined;
  let releasePending: (() => void) | undefined;

  return {
    observe(method: string, params: unknown): void {
      if (method === "Page.frameNavigated") {
        const { frame } = params as Protocol.Page.FrameNavigatedEvent;
        if (frame.parentId === undefined) {
          mainFrameId = frame.id;
        }
        return;
      }
      if (method === "Page.frameStoppedLoading") {
        const { frameId } = params as Protocol.Page.FrameStoppedLoadingEvent;
        if (frameId === mainFrameId) {
          releasePending?.();
        }
      }
    },
    /**
     * A `promise` that resolves on the main frame's next load, or after
     * `capMs`, whichever comes first. Create it before forwarding the navigate
     * so a load racing the answer is not missed; `cancel` resolves it at once
     * (a same-document navigation that will never fire a load).
     */
    nextMainFrameLoad(capMs: number): HeldNavigate {
      let resolveLoad!: () => void;
      const promise = new Promise<void>((resolve) => {
        resolveLoad = resolve;
      });
      const cap: { timer?: ReturnType<typeof setTimeout> } = {};
      const done = () => {
        clearTimeout(cap.timer);
        if (releasePending === done) {
          releasePending = undefined;
        }
        resolveLoad();
      };
      cap.timer = setTimeout(done, capMs);
      releasePending = done;
      return { cancel: done, promise };
    },
  };
}

export function hasLoaderId(result: unknown): boolean {
  return (
    typeof result === "object" &&
    result !== null &&
    typeof (result as { loaderId?: unknown }).loaderId === "string"
  );
}

/**
 * What a page just made came to at its first address: on a page there, one
 * that says why it could not be reached included (`loaded`); refused by the
 * browser outright, as an address it cannot read is; or still blank
 * (`stayedBlank`), with the browser's word for why, as an address that is a
 * file to download or that answers with nothing leaves it.
 */
export type NewTabLoad =
  | { isDownload: boolean; stayedBlank: string }
  | { loaded: true }
  | { refused: string };

/** What the browser says of a navigation that ended with the page where it was. */
const NAVIGATION_ABORTED = "net::ERR_ABORTED";

/**
 * Sends a page that was just made to its first address, as an agent's work
 * in it, and waits for the load, capped.
 */
export async function loadInNewTab(
  browser: Pick<BrowserConfig, "events" | "sendCommand">,
  targetId: BrowserTargetId,
  url: string,
): Promise<NewTabLoad> {
  const gate = createMainFrameLoadGate();
  let load: HeldNavigate | undefined;
  const stop = watchBrowserEvents(browser, targetId, {
    // Nothing loads any longer in a page that went.
    onDetach: () => {
      load?.cancel();
    },
    onEvent: (method, params, frame) => {
      if (frame === undefined) {
        gate.observe(method, params);
      }
    },
  });
  try {
    await browser.sendCommand(targetId, "Page.enable", {});
    load = gate.nextMainFrameLoad(NAVIGATE_HOLD_CAP_MS);
    const { errorText, isDownload, loaderId } = await browser.sendCommand(
      targetId,
      "Page.navigate",
      { url },
    );
    if (isDownload === true || errorText === NAVIGATION_ABORTED) {
      return {
        isDownload: isDownload === true,
        stayedBlank: errorText ?? NAVIGATION_ABORTED,
      };
    }
    if (typeof loaderId === "string") {
      await load.promise;
    }
    return { loaded: true };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  } finally {
    load?.cancel();
    stop();
  }
}

/** Why an agent has no page at the address it asked for, as it is told. */
export function whyNoPage(
  url: string,
  load: Exclude<NewTabLoad, { loaded: true }>,
): string {
  return `${url} did not open: ${"refused" in load ? load.refused : load.stayedBlank}`;
}

/**
 * Calls `went` once, as the main frame of a blank page first goes to an
 * address, one it could not reach included, unless the answer is called or
 * the page goes first.
 */
export function onFirstAddress(
  browser: Pick<BrowserConfig, "events" | "sendCommand">,
  targetId: BrowserTargetId,
  went: () => void,
): () => void {
  const stop = watchBrowserEvents(browser, targetId, {
    onEvent: (method, params, frameSession) => {
      if (method !== "Page.frameNavigated" || frameSession !== undefined) {
        return;
      }
      const { frame } = params as Protocol.Page.FrameNavigatedEvent;
      if (frame.parentId === undefined && frame.url !== "about:blank") {
        stop();
        went();
      }
    },
  });
  // Without it the page says nothing of where it goes.
  browser.sendCommand(targetId, "Page.enable", {}).catch(() => undefined);
  return stop;
}
