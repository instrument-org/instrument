import { type PageError } from "@instrument-org/workspace/electron";
import type { Session, WebContents, WebFrameMain } from "electron";

import { guests } from "./guest-registry";

/**
 * Failed loads that are no fault of the page: a request the ad blocker
 * stopped, and one cut off by the page leaving.
 */
const NOT_A_FAULT = /^net::ERR_(?:BLOCKED_BY_CLIENT|ABORTED)$/;

/**
 * Hands each error a guest's page logs to the agents driving its tab
 * (`pageErrorListeners`), read from outside the page: its console from the
 * `console-message` Chromium reports to the app, and its failed loads from
 * the session's own record of requests. Nothing is enabled in the page's
 * debugger to hear them, so the page has nothing to notice.
 *
 * Electron 45 reports a frame in the page's own process as the main frame,
 * so those count with the page, as they did over its debugger session; a
 * frame in a process of its own, on a site mostly an ad, is left out.
 */
export function reportPageErrors(guestSession: Session) {
  guestSession.webRequest.onErrorOccurred((details) => {
    if (!NOT_A_FAULT.test(details.error)) {
      tell(details.webContentsId, details.frame, {
        kind: "load",
        text: `Failed to load resource: ${details.error} ${details.url}`,
      });
    }
  });
  guestSession.webRequest.onCompleted((details) => {
    if (details.statusCode >= 400) {
      tell(details.webContentsId, details.frame, {
        kind: "load",
        text: `Failed to load resource: the server responded with a status of ${details.statusCode} ${details.url}`,
      });
    }
  });
}

/** Hands on each error `contents` logs to its console; see `reportPageErrors`. */
export function reportConsoleErrors(contents: WebContents) {
  contents.on("console-message", ({ frame, level, message }) => {
    if (level === "error") {
      tell(contents.id, frame, {
        kind: message.startsWith("Uncaught ") ? "exception" : "console",
        text: message,
      });
    }
  });
}

function tell(
  webContentsId: number | undefined,
  frame: null | undefined | WebFrameMain,
  error: Omit<PageError, "at">,
) {
  const entry =
    webContentsId === undefined ? undefined : guests.entryOf(webContentsId);
  const contents = entry?.webContents;
  if (
    !entry ||
    entry.pageErrorListeners.size === 0 ||
    !contents ||
    contents.isDestroyed() ||
    (frame &&
      !frame.isDestroyed() &&
      frame.processId !== contents.mainFrame.processId)
  ) {
    return;
  }
  const at = Date.now();
  for (const listener of entry.pageErrorListeners) {
    listener({ ...error, at });
  }
}
