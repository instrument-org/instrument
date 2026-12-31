import { type BrowserWindow } from "electron";

import { publisher } from "@/electron-main/rpc/publisher";

import { followSwipes, watchSwipes } from "./mac-native";
import { createScopedLogger } from "./electron-logger";

const log = createScopedLogger("trackpad-swipes");

let isWatching = false;
let saidNone = false;
const followed = new Set<BrowserWindow>();

function numberOf(window: BrowserWindow) {
  return Number(window.getMediaSourceId().split(":")[1]);
}

/**
 * Tells an app window of each two-finger swipe over it that nothing under the
 * pointer used to scroll (`window.trackpad-swipe`), for the window to answer.
 * macOS only. Where Chromium has no place for the recognizer, two fingers
 * scroll and nothing more.
 */
export function followTrackpadSwipes(window: BrowserWindow) {
  if (process.platform !== "darwin") {
    return;
  }
  if (!isWatching) {
    isWatching = true;
    watchSwipes(({ windowNumber, ...swipe }) => {
      const over = [...followed].find(
        (each) => !each.isDestroyed() && numberOf(each) === windowNumber,
      );
      if (over) {
        const zoom = over.webContents.getZoomFactor();
        publisher.publish("window.trackpad-swipe", {
          swipe: { ...swipe, x: swipe.x / zoom, y: swipe.y / zoom },
          webContentsId: over.webContents.id,
        });
      }
    });
  }
  followed.add(window);
  window.once("closed", () => {
    followed.delete(window);
  });
  // A renderer that starts again draws in a new view.
  window.webContents.on("did-finish-load", () => {
    if (followSwipes(numberOf(window)) === false && !saidNone) {
      saidNone = true;
      log.warn("no page view takes a recognizer: two fingers only scroll");
    }
  });
}
