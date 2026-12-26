import type { Bitmap } from "@instrument-org/workspace/electron";

import type { BrowserEntry } from "./entry";

import { capturedPixels } from "../lib/captured-pixels";
import { captureFrame } from "./capture-frame";

/** The longest one frame is waited for. */
const FRAME_DEADLINE_MS = 5000;

/**
 * Marks the guest as being cast: an agent's `Page.startScreencast`, whose
 * frames the workspace's CDP bridge takes one at a time
 * (`captureScreencastFrame`) and encodes. A guest being cast stays awake.
 */
export function startScreencast(entry: BrowserEntry) {
  entry.screencasting = true;
}

export function stopScreencast(entry: BrowserEntry) {
  entry.screencasting = false;
}

/**
 * A frame of the guest's screencast as its pixels: the part of the page at
 * its top left, `rect` in the page's own coordinates, with the agent's
 * pointer as the person sees it. A covered or minimized Studio window draws
 * no frames for the guest, so it is made to draw, or a recording made while
 * the person is in another app would stall on the first navigation.
 */
export async function captureScreencastFrame(
  entry: BrowserEntry,
  rect: { height: number; width: number },
): Promise<Bitmap> {
  // electron/electron#50249: webContents is undefined after destruction in Electron 41+
  const wc = entry.webContents;
  if (!wc || wc.isDestroyed()) {
    throw new Error("webContents unavailable");
  }
  const image = await captureFrame(wc, {
    deadlineMs: FRAME_DEADLINE_MS,
    forceDraw: true,
    rect: { ...rect, x: 0, y: 0 },
  });
  const { bitmap, height, width } = capturedPixels(image);
  return { data: bitmap, height, width };
}
