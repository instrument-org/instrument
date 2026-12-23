import type { Protocol } from "devtools-protocol";

import {
  type BrowserConfig,
  type BrowserTargetId,
  type JudgedDocument,
} from "../../types";
import { captureClip, documentClip } from "./capture-clip";
import { encodeJpeg } from "./jpeg";
import { type Bitmap, pngIccProfile } from "./png";
import { runPictureJob } from "./run-job";

const ANSWERED = new Set(["Page.captureScreenshot", "Page.printToPDF"]);

/** Whether `answerCapture` answers `method`, rather than the guest's debugger. */
export function isAnsweredCapture(method: string): boolean {
  return ANSWERED.has(method);
}

/**
 * A bitmap encoded as a capture asks: a JPEG for `jpeg`, with `iccProfile`
 * in it where there is one, else a PNG, a fast one for `fast` (`encodePng`),
 * each off this thread.
 */
export async function encodeCapture(
  bitmap: Bitmap,
  format: Protocol.Page.CaptureScreenshotRequest["format"],
  quality: number | undefined,
  {
    fast = false,
    iccProfile,
  }: { fast?: boolean; iccProfile?: Uint8Array | undefined } = {},
): Promise<Uint8Array> {
  return format === "jpeg"
    ? await encodeJpeg(bitmap, quality ?? 80, { iccProfile })
    : await runPictureJob(
        "png",
        { ...bitmap, fast },
        { handOver: [bitmap.data] },
      );
}

export const base64Of = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    "base64",
  );

/**
 * Answers a page capture or print the way the guest's debugger would, with
 * main giving only what it alone can (`BrowserConfig.capture`): the
 * viewport's pixels, the printed PDF's bytes, and a hold on the page while
 * a capture beyond the viewport is taken a piece at a time through `send`.
 * Encoding, joining the pieces and the base64 of the answer are done here.
 * A capture with a clip inside the viewport is the debugger's, sent on as
 * asked.
 */
export async function answerCapture({
  capture,
  frameSession,
  judged,
  method,
  params,
  send,
  targetId,
}: {
  capture: NonNullable<BrowserConfig["capture"]>;
  frameSession: string | undefined;
  judged: JudgedDocument | undefined;
  method: string;
  params: unknown;
  /** Sends a command to the page, behind the checks every command gets. */
  send: (method: string, params: unknown) => Promise<unknown>;
  targetId: BrowserTargetId;
}): Promise<unknown> {
  // Both are of the whole tab, its surface or its document, which a frame
  // has none of its own.
  if (frameSession !== undefined) {
    throw new Error(
      `${method} works on the whole tab, not inside a frame. Send it to the tab itself.`,
    );
  }
  if (method === "Page.printToPDF") {
    return {
      data: base64Of(await capture.printToPDF(targetId, params, judged)),
    } satisfies Protocol.Page.PrintToPDFResponse;
  }
  // agent-browser's params, typed by the protocol rather than checked.
  const asked = (params ?? {}) as Protocol.Page.CaptureScreenshotRequest;
  // agent-browser asks for an element (a selector or a ref) and for the
  // whole page (`--full`) the same way: beyond the viewport, with a clip in
  // document coordinates. Either is taken a viewport's worth at a time,
  // since the `<webview>` guest's compositor surface is pinned to the
  // viewport and Chromium fills a larger clip by repeating the first
  // viewport's worth.
  if (asked.captureBeyondViewport === true) {
    // The debugger's answer, typed by the protocol rather than checked.
    const metrics = (await send(
      "Page.getLayoutMetrics",
      {},
    )) as Partial<Protocol.Page.GetLayoutMetricsResponse>;
    // The visual viewport's size, unlike the layout viewport's, keeps the
    // fraction of a pixel a zoomed page measures the viewport as.
    const viewport = metrics.cssVisualViewport;
    const clip =
      asked.clip ??
      (metrics.cssContentSize && documentClip(metrics.cssContentSize));
    if (!clip || !viewport) {
      throw new Error(
        "The page did not report its size, so nothing beyond the viewport could be captured. Capture the viewport with `agent-browser screenshot`, or export the page with `agent-browser pdf <path>`.",
      );
    }
    // A long page is many captures, each of which the guest has to draw:
    // held, so it is not put to sleep between two of them.
    const { pageZoom } = await capture.hold(targetId);
    try {
      return await captureClip({
        join: async (pieces, format, quality) => {
          if (format !== "jpeg") {
            return await runPictureJob("joinedPng", pieces);
          }
          // On a display that is not sRGB the guest tags each piece with the
          // display's profile, the same for every piece of one capture.
          const first = pieces.pieces[0];
          const iccProfile = first && pngIccProfile(first.png);
          return await encodeCapture(
            await runPictureJob("join", pieces),
            format,
            quality,
            { iccProfile },
          );
        },
        pageZoom,
        request: { ...asked, clip },
        send: (request) => send("Page.captureScreenshot", request),
        viewport,
      });
    } finally {
      capture.release(targetId);
    }
  }
  if (asked.clip) {
    return await send(method, params);
  }
  // The viewport: the shape agent-browser's `screenshot` and its recorder
  // ask for.
  const frame = await capture.frame(targetId, judged);
  return {
    data: base64Of(await encodeCapture(frame, asked.format, asked.quality)),
  } satisfies Protocol.Page.CaptureScreenshotResponse;
}
