import type { Protocol } from "devtools-protocol";

import {
  type BrowserConfig,
  type BrowserTargetId,
  type JudgedDocument,
} from "../../types";
import { captureClip, documentClip } from "./capture-clip";
import { encodeJpeg } from "./jpeg";
import { type Bitmap } from "./png";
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
 * Before each capture beyond the viewport, Chromium lays the page out at a
 * viewport one pixel square, a workaround for a scrollbar bug in
 * `PageHandler::CaptureScreenshot`. At that width text wraps a word or less
 * to a line: a long article laid out millions of pixels tall, and its
 * renderer took close to a minute a capture to record it, past the
 * command's timeout. This sheet holds the page at its own width only while
 * the viewport is that narrow, which no real one is, so the capture comes
 * out the same. It is adopted, not added to the document as an element,
 * which the page's mutation observers would hear of.
 */
const ADD_WIDTH_SHEET = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("@media (max-width: 10px) { html { min-width: " + innerWidth + "px !important } }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return sheet;
})()`;
const REMOVE_WIDTH_SHEET = `function () {
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== this);
}`;

/** Runs `take` with `ADD_WIDTH_SHEET` adopted by the page, through `send`. */
async function atPageWidth<T>(
  send: (method: string, params: unknown) => Promise<unknown>,
  take: () => Promise<T>,
): Promise<T> {
  // The debugger's answer, typed by the protocol rather than checked.
  const added = (await send("Runtime.evaluate", {
    expression: ADD_WIDTH_SHEET,
  }).catch(() => undefined)) as
    | Partial<Protocol.Runtime.EvaluateResponse>
    | undefined;
  const objectId = added?.exceptionDetails
    ? undefined
    : added?.result?.objectId;
  try {
    return await take();
  } finally {
    if (objectId) {
      await send("Runtime.callFunctionOn", {
        functionDeclaration: REMOVE_WIDTH_SHEET,
        objectId,
      })
        .then(() => send("Runtime.releaseObject", { objectId }))
        .catch(() => undefined);
    }
  }
}

/**
 * Answers a page capture or print the way the guest's debugger would, with
 * main giving only what it alone can (`BrowserConfig.capture`): the
 * viewport's pixels, the printed PDF's bytes, and a hold on the page while
 * a capture of a clip is taken a piece at a time through `send`. Encoding,
 * joining the pieces and the base64 of the answer are done here.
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
  // whole page (`--full`) the same way: with a clip in document
  // coordinates, beyond the viewport unless the clip is in view. Either is
  // taken a viewport's worth at a time, since the `<webview>` guest's
  // compositor surface is pinned to the viewport and Chromium fills a
  // larger clip by repeating the first viewport's worth.
  if (asked.captureBeyondViewport === true || asked.clip) {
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
      return await atPageWidth(send, () =>
        captureClip({
          join: async (pieces, format, quality) => {
            if (format !== "jpeg") {
              return await runPictureJob("joinedPng", pieces);
            }
            const joined = await runPictureJob("join", pieces);
            return await encodeCapture(joined, format, quality, {
              iccProfile: joined.iccProfile,
            });
          },
          pageZoom,
          request: { ...asked, clip },
          send: (request) => send("Page.captureScreenshot", request),
          viewport,
        }),
      );
    } finally {
      capture.release(targetId);
    }
  }
  // The viewport: the shape agent-browser's `screenshot` and its recorder
  // ask for.
  const frame = await capture.frame(targetId, judged);
  return {
    data: base64Of(await encodeCapture(frame, asked.format, asked.quality)),
  } satisfies Protocol.Page.CaptureScreenshotResponse;
}
