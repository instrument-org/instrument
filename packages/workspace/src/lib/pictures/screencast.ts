import type { Protocol } from "devtools-protocol";

import {
  type BrowserConfig,
  type BrowserTargetId,
  type JudgedDocument,
} from "../../types";
import { base64Of, encodeCapture } from "./answer-capture";
import { type Bitmap } from "./png";

/** How often a frame is asked for, while main is not already taking one. */
const SCREENCAST_INTERVAL_MS = 100;

/** The most frames taken and not yet sent: the one being encoded and the next. */
const MOST_TAKEN = 2;

/**
 * Casts a tab as `Page.startScreencast` asks, which a guest's debugger
 * cannot: every `SCREENCAST_INTERVAL_MS`, main gives a frame's pixels
 * (`capture.screencastFrame`), which are encoded here, one after another,
 * and handed to `send` as `Page.screencastFrame` events in the order they
 * were taken. Main takes one frame at a time, and the next while the one
 * before is encoded; a tick is skipped while main is taking one or two are
 * waiting to be sent, so a slow encode takes fewer frames from main rather
 * than piling them up. No frame is taken while `withheld` says the page
 * shows what the agent may not see. Answers the function that stops it,
 * after which a frame on its way goes nowhere.
 */
export function startScreencast({
  capture,
  failed,
  judged,
  params,
  send,
  targetId,
  withheld,
}: {
  capture: Pick<NonNullable<BrowserConfig["capture"]>, "screencastFrame">;
  /** A frame that could not be taken or encoded; the next tick tries again. */
  failed: (error: unknown) => void;
  /** The document each frame is judged against, as a command's is. */
  judged: () => JudgedDocument | undefined;
  params: unknown;
  send: (frame: Protocol.Page.ScreencastFrameEvent) => void;
  targetId: BrowserTargetId;
  withheld: () => boolean;
}): () => void {
  // agent-browser's params, typed by the protocol rather than checked.
  const asked = (params ?? {}) as Protocol.Page.StartScreencastRequest;
  const rect = {
    height: asked.maxHeight ?? 720,
    width: asked.maxWidth ?? 1280,
  };
  let stopped = false;
  let taking = false;
  let taken = 0;
  let encoded = Promise.resolve();
  let frameNumber = 0;

  const report = (error: unknown) => {
    if (!stopped) {
      failed(error);
    }
  };

  const encodeAndSend = async (bitmap: Bitmap, timestamp: number) => {
    // Fast, since how many frames a recording gets is how fast they are
    // encoded here.
    const data = base64Of(
      await encodeCapture(bitmap, asked.format ?? "jpeg", asked.quality ?? 80, {
        fast: true,
      }),
    );
    if (stopped) {
      return;
    }
    frameNumber += 1;
    send({
      data,
      metadata: {
        deviceHeight: rect.height,
        deviceWidth: rect.width,
        offsetTop: 0,
        pageScaleFactor: 1,
        scrollOffsetX: 0,
        scrollOffsetY: 0,
        timestamp,
      },
      sessionId: frameNumber,
    });
  };

  const tick = () => {
    if (stopped || taking || taken === MOST_TAKEN || withheld()) {
      return;
    }
    taking = true;
    taken += 1;
    capture
      .screencastFrame(targetId, rect, judged())
      .then(
        (bitmap) => {
          const timestamp = Date.now() / 1000;
          encoded = encoded
            .then(() => encodeAndSend(bitmap, timestamp))
            .catch(report)
            .finally(() => {
              taken -= 1;
            });
        },
        (error: unknown) => {
          taken -= 1;
          report(error);
        },
      )
      .finally(() => {
        taking = false;
      });
  };

  const interval = setInterval(tick, SCREENCAST_INTERVAL_MS);
  tick();
  return () => {
    stopped = true;
    clearInterval(interval);
  };
}
