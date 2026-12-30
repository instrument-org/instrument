import type { Protocol } from "devtools-protocol";

import { MAX_SCREENSHOT_PIXELS } from "../shell-commands/agent-browser-screenshot-cut";
import { type PiecesToJoin, placedSize } from "./join-pieces";
import { pngSize } from "./png";

type Clip = Protocol.Page.Viewport;

/**
 * One capture of a clip cut into several: what to capture, and how much of
 * its left and top, in the clip's units, to leave out, which an earlier
 * piece already holds.
 */
export interface Piece {
  clip: Clip;
  skip: { x: number; y: number };
}

/** The whole document as a clip, for a capture beyond the viewport that names none. */
export function documentClip({ height, width, x, y }: Protocol.DOM.Rect): Clip {
  return { height, scale: 1, width, x, y };
}

/**
 * A clip measured in the page's own px, in the px a capture reads its clip
 * in. The guest's debugger reads a clip as the px of an unzoomed page while
 * the page is laid out, and measures its elements and itself, in px its zoom
 * has scaled, so a clip the page's measurements gave is that many times off
 * in place and in size on a zoomed page.
 */
export function clipAtZoom(clip: Clip, pageZoom: number): Clip {
  return {
    ...clip,
    height: clip.height * pageZoom,
    width: clip.width * pageZoom,
    x: clip.x * pageZoom,
    y: clip.y * pageZoom,
  };
}

/**
 * A clip cut down, on a side that would come out larger than `maxPixels`, to
 * just over what fills them, keeping its top left corner; the image is then
 * cut to `maxPixels` exactly. `pixelsPerUnit` is how many pixels of the image
 * one unit of the clip came out as, each way.
 */
export function cappedClip(
  clip: Clip,
  pixelsPerUnit: { x: number; y: number },
  maxPixels: number,
): Clip {
  return {
    ...clip,
    height: Math.min(clip.height, Math.ceil(maxPixels / pixelsPerUnit.y) + 1),
    width: Math.min(clip.width, Math.ceil(maxPixels / pixelsPerUnit.x) + 1),
  };
}

/**
 * A clip cut into rows of pieces the viewport's size, left to right and top
 * down. A clip the viewport has room for is one piece, reaching past it to
 * the right and down.
 *
 * Every piece is the viewport's size: the last of a row or a column reaches
 * back over the one before it rather than being smaller, and says how much
 * of it to skip, and a piece reaching past the clip is cut where the image
 * ends. The guest returns a capture exactly the viewport's size in the
 * display's color space and says so, and any other size in the same space
 * without saying so, so pieces of another size come back as colors nothing
 * can tell apart from sRGB's.
 */
export function viewportPiecesOf(
  clip: Clip,
  viewport: Pick<Protocol.Page.LayoutViewport, "clientHeight" | "clientWidth">,
): Piece[][] {
  const width = Math.max(1, Math.floor(viewport.clientWidth / clip.scale));
  const height = Math.max(1, Math.floor(viewport.clientHeight / clip.scale));
  const rows: Piece[][] = [];
  for (let top = 0; top < clip.height; top += height) {
    const y = Math.max(0, Math.min(top, clip.height - height));
    const row: Piece[] = [];
    for (let left = 0; left < clip.width; left += width) {
      const x = Math.max(0, Math.min(left, clip.width - width));
      row.push({
        clip: {
          height,
          scale: clip.scale,
          width,
          x: clip.x + x,
          y: clip.y + y,
        },
        skip: { x: left - x, y: top - y },
      });
    }
    rows.push(row);
  }
  return rows;
}

/**
 * The piece that is the visible viewport, for a clip that lies inside it
 * and comes out no larger than it, which is then taken without reaching
 * beyond the viewport: the capture
 * agent-browser asks for of an element in view, which fires no `resize` on
 * the page. Undefined for a clip that does not.
 */
function visiblePieceOf(
  clip: Clip,
  viewport: Pick<
    Protocol.Page.VisualViewport,
    "clientHeight" | "clientWidth" | "pageX" | "pageY"
  >,
): Piece | undefined {
  const width = Math.max(1, Math.floor(viewport.clientWidth / clip.scale));
  const height = Math.max(1, Math.floor(viewport.clientHeight / clip.scale));
  const inside =
    clip.x >= viewport.pageX &&
    clip.y >= viewport.pageY &&
    // Scaled down, a clip larger than the viewport comes out no larger than
    // it, but the page past the viewport is not drawn.
    clip.x + clip.width <=
      viewport.pageX + Math.min(viewport.clientWidth, width) &&
    clip.y + clip.height <=
      viewport.pageY + Math.min(viewport.clientHeight, height);
  return inside
    ? {
        clip: {
          height,
          scale: clip.scale,
          width,
          x: viewport.pageX,
          y: viewport.pageY,
        },
        skip: { x: clip.x - viewport.pageX, y: clip.y - viewport.pageY },
      }
    : undefined;
}

/**
 * Captures a clip that lies anywhere in the document, an element or the
 * whole page, without scrolling it. A `<webview>` guest draws a clip beyond
 * the viewport correctly only up to the viewport's own size, and past that
 * repeats the first viewport's worth, so a larger clip is taken a viewport
 * at a time, each piece a PNG the guest's debugger answers, and the pieces
 * are joined into one image (`join`). The guest lays the page out once, at
 * the scroll position it is at, and each capture moves only what is drawn,
 * so an element fixed to the viewport is in the image once, where that
 * scroll position puts it. Only the pieces' sizes are read here, from their
 * headers: decoding, joining and encoding are `join`'s, even of a clip
 * one piece holds, which is cut out of it there.
 *
 * The image is at most `maxPixels` on either side: a clip that would come
 * out larger is cut there, from its top left corner.
 */
export async function captureClip({
  join,
  maxPixels = MAX_SCREENSHOT_PIXELS,
  pageZoom = 1,
  request: asked,
  send,
  viewport: laidOut,
}: {
  /** Joins the pieces into one image in the format and quality asked, answering it encoded. */
  join: (
    pieces: PiecesToJoin,
    format: Protocol.Page.CaptureScreenshotRequest["format"],
    quality: number | undefined,
  ) => Promise<Uint8Array>;
  maxPixels?: number;
  /** The page's zoom, which the clip and the viewport are measured under. */
  pageZoom?: number;
  request: Protocol.Page.CaptureScreenshotRequest & { clip: Clip };
  /** Sends one capture to the guest's debugger. */
  send: (request: Protocol.Page.CaptureScreenshotRequest) => Promise<unknown>;
  /** The visible viewport, where it lies in the document and its size. */
  viewport: Pick<
    Protocol.Page.VisualViewport,
    "clientHeight" | "clientWidth" | "pageX" | "pageY"
  >;
}): Promise<unknown> {
  const request = { ...asked, clip: clipAtZoom(asked.clip, pageZoom) };
  // In the guest's units the viewport is whole pixels, which the zoomed
  // page measures as a fraction of its own.
  const viewport = {
    clientHeight: Math.round(laidOut.clientHeight * pageZoom),
    clientWidth: Math.round(laidOut.clientWidth * pageZoom),
    pageX: laidOut.pageX * pageZoom,
    pageY: laidOut.pageY * pageZoom,
  };
  const visible = visiblePieceOf(request.clip, viewport);
  const firstClip =
    visible?.clip ?? viewportPiecesOf(request.clip, viewport)[0]?.[0]?.clip;
  if (!firstClip) {
    return await send(request);
  }
  const { quality: _quality, ...rest } = request;
  const take = async (clip: Clip) => {
    // The debugger's answer, typed by the protocol rather than checked.
    const { data } = (await send({
      ...rest,
      captureBeyondViewport: !visible,
      clip,
      format: "png",
    })) as Protocol.Page.CaptureScreenshotResponse;
    const png = Buffer.from(data, "base64");
    const size = pngSize(png);
    if (!size) {
      throw new Error("The page's capture was not a PNG");
    }
    return { png, ...size };
  };
  // The first piece says how many pixels a unit of the clip comes out as,
  // which the device's scale and the page's zoom decide between them.
  const first = await take(firstClip);
  const pixelsPerUnit = {
    x: first.width / firstClip.width,
    y: first.height / firstClip.height,
  };
  const capped = cappedClip(request.clip, pixelsPerUnit, maxPixels);
  const rows = visible ? [[visible]] : viewportPiecesOf(capped, viewport);
  const pieces: PiecesToJoin["pieces"] = [];
  let width: number | undefined;
  let top = 0;
  for (const row of rows) {
    let left = 0;
    let rowHeight = 0;
    for (const { clip, skip } of row) {
      const piece =
        clip.width === firstClip.width &&
        clip.height === firstClip.height &&
        clip.x === firstClip.x &&
        clip.y === firstClip.y
          ? first
          : await take(clip);
      const skipped = {
        x: Math.round(skip.x * pixelsPerUnit.x),
        y: Math.round(skip.y * pixelsPerUnit.y),
      };
      pieces.push({ left, png: piece.png, skip: skipped, top });
      const placed = placedSize(piece, skipped);
      left += placed.width;
      rowHeight = placed.height;
    }
    width ??= left;
    top += rowHeight;
  }
  // As large as the clip comes out, rounded up, where the pieces reach
  // past it, and no larger than what they hold. A zoomed clip's size is a
  // product a hair over a whole number of pixels (220.00000000000003 is
  // 200 at 110%), which is that number.
  const pixelsOf = (units: number, perUnit: number) =>
    Math.ceil(units * perUnit - 1e-6);
  const joined = await join(
    {
      height: Math.min(
        maxPixels,
        pixelsOf(capped.height, pixelsPerUnit.y),
        top,
      ),
      pieces,
      width: Math.min(
        maxPixels,
        pixelsOf(capped.width, pixelsPerUnit.x),
        width ?? 0,
      ),
    },
    request.format,
    request.quality,
  );
  return {
    data: Buffer.from(
      joined.buffer,
      joined.byteOffset,
      joined.byteLength,
    ).toString("base64"),
  } satisfies Protocol.Page.CaptureScreenshotResponse;
}
