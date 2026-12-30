import { ok } from "neverthrow";
import { z } from "zod";

import { executeError } from "./execute-error";
import {
  type ImageSize,
  type ImageViewLimits,
  imageViewSize,
} from "./image-view-size";
import { measureImage, renderImage } from "./render-image";

// Multiplier that pushes a crop's size past any budget, so imageViewSize comes
// back down to the largest in-budget size instead of leaving it as-is.
const MAGNIFY_PROBE = 10_000;

// The smallest source rectangle worth magnifying, on either edge. Set low on
// purpose: the job is to catch a rectangle that carries no picture at all, not
// to judge how tight a legitimate crop may be. A model narrowing onto one glyph
// of an 8000px scan is asking for hundreds of source pixels and never trips it.
const MIN_SOURCE_EDGE = 8;

// Providers cap a single image near 5 MB encoded; base64 adds a third.
const MAX_RENDERED_BYTES = Math.floor((5 * 1024 * 1024 * 3) / 4);

// Some models support more formats, but this should be safe across most.
export const SUPPORTED_IMAGE_FORMATS = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

// Said to the agent when ffmpeg cannot run at all. It names the missing piece
// rather than the file, so the agent stops re-reading something that is fine,
// and it points at the one thing left that might work.
const FFMPEG_UNAVAILABLE_NOTE = [
  "Image conversion is unavailable on this system, so this image cannot be resized or magnified.",
  "Read it without a region, or convert it to a smaller PNG or JPEG and read that.",
].join(" ");

export const RegionSchema = z.object({
  x1: z.number().int().meta({ description: "Left edge, in pixels" }),
  x2: z.number().int().meta({ description: "Right edge, in pixels" }),
  y1: z.number().int().meta({ description: "Top edge, in pixels" }),
  y2: z.number().int().meta({ description: "Bottom edge, in pixels" }),
});

export type RegionInput = z.output<typeof RegionSchema>;

/**
 * Crop a region out of the full-resolution file and hand it back magnified.
 *
 * Two things make this readable where the full view was not. The crop comes
 * from the file on disk, so it uses every pixel the image has rather than the
 * ones that survived the downscale the model was shown. And it is scaled up to
 * fill the whole image budget, so what was a handful of pixels gets spread over
 * as many of the provider's patches as the region's shape allows.
 *
 * Not every rectangle that arrives is a zoom. Two shapes come back `ignored`,
 * for the caller to answer with the ordinary whole-image read: one that names no
 * place, and one that names the whole picture. Measured across a corpus of real
 * reads, those two are the overwhelming majority of the rectangles models send,
 * and neither can be honored -- there is nothing in them to magnify.
 */
export async function cropRegion({
  fileData,
  limits,
  region,
  signal,
  size,
  view,
}: {
  fileData: Buffer;
  limits: ImageViewLimits;
  region: RegionInput;
  signal: AbortSignal;
  size: ImageSize;
  view: ImageSize;
}) {
  const asked = {
    x1: Math.min(region.x1, region.x2),
    x2: Math.max(region.x1, region.x2),
    y1: Math.min(region.y1, region.y2),
    y2: Math.max(region.y1, region.y2),
  };
  const left = clamp(asked.x1, 0, view.width);
  const right = clamp(asked.x2, 0, view.width);
  const top = clamp(asked.y1, 0, view.height);
  const bottom = clamp(asked.y2, 0, view.height);

  // A rectangle anchored at the top-left corner and too small to hold a picture
  // is the shape of an object whose fields were populated with defaults, not a
  // place on the image. Observed shapes include (0,0)-(0,0), (0,0)-(1,1), and
  // (-1,-1)-(0,0), all on the first read of an image the model has not seen
  // yet, which is why the test is on the clamped corners rather than the ones
  // that arrived. (0,0)-(1,1) is also what the whole image looks like to a
  // model guessing at fractional coordinates. Every reading of these points at
  // the same answer, so give that answer.
  //
  // Only at the origin. The same rectangle anywhere else does express a
  // location, and the errors below are what recover a model that meant
  // somewhere and got the coordinate space wrong.
  if (left === 0 && top === 0 && right <= 1 && bottom <= 1) {
    return ok({
      asked,
      reason: "no-place" as const,
      state: "ignored" as const,
    });
  }

  if (right - left < 1 || bottom - top < 1) {
    return executeError(
      [
        `Region (${region.x1},${region.y1})-(${region.x2},${region.y2}) is empty`,
        `or outside the ${view.width}x${view.height} image.`,
        "Give two corners in that pixel space, with the origin at the top-left.",
      ].join(" "),
    );
  }

  // A rectangle covering everything asks for the picture that was already sent.
  // The crop would come back at the same budget the preview was rendered to, so
  // there is no detail in it that the first read did not carry -- only a second
  // full-budget image in the transcript, and, for a file already inside the
  // budget, the same pixels interpolated larger.
  if (left === 0 && top === 0 && right >= view.width && bottom >= view.height) {
    return ok({
      asked,
      reason: "whole-image" as const,
      state: "ignored" as const,
    });
  }

  // Both corners are mapped, each on its own axis, rather than mapping the
  // origin and scaling the extent. The view's height is a rounded value, so its
  // aspect ratio is not exactly the original's and one shared factor drifts
  // vertically. Deriving the extent from two clamped corners also keeps
  // `left + width` inside the source, which rounding them apart does not: a
  // region touching the right or bottom edge could ask ffmpeg to crop one pixel
  // past the image and fail the render instead of landing on the edge.
  const scaleX = size.width / view.width;
  const scaleY = size.height / view.height;
  const sourceLeft = clamp(Math.round(left * scaleX), 0, size.width - 1);
  const sourceTop = clamp(Math.round(top * scaleY), 0, size.height - 1);
  const source = {
    height:
      clamp(Math.round(bottom * scaleY), sourceTop + 1, size.height) -
      sourceTop,
    left: sourceLeft,
    top: sourceTop,
    width:
      clamp(Math.round(right * scaleX), sourceLeft + 1, size.width) -
      sourceLeft,
  };

  // Magnifying a handful of pixels to fill the budget produces interpolation and
  // nothing else, and the result does not look like nothing -- it looks like a
  // flat expanse of color, which a model reads as evidence that the picture is
  // blank. Measured: a model opened a read with a 1x1 rectangle and reported
  // back that the screenshot was a solid dark-green screen. Refusing costs a
  // round trip; answering costs the model's belief about what it was shown.
  //
  // At the origin this is the defaults-shaped rectangle again, arriving on a
  // large enough image that a few view pixels still map to fewer than
  // `MIN_SOURCE_EDGE` source ones. Same answer as above.
  if (source.width < MIN_SOURCE_EDGE || source.height < MIN_SOURCE_EDGE) {
    if (left === 0 && top === 0) {
      return ok({
        asked,
        reason: "no-place" as const,
        state: "ignored" as const,
      });
    }

    return executeError(
      [
        `Region (${region.x1},${region.y1})-(${region.x2},${region.y2}) covers`,
        `${source.width}x${source.height} pixels of the source image, too few to`,
        `magnify into anything readable. Give a rectangle covering at least`,
        `${MIN_SOURCE_EDGE}x${MIN_SOURCE_EDGE} pixels, in the`,
        `${view.width}x${view.height} space the image was shown to you in.`,
      ].join(" "),
    );
  }

  // Ask for a size far past the budget so the search comes back down to the
  // largest one that fits, which is the most magnification this shape allows.
  const target = imageViewSize({
    height: source.height * MAGNIFY_PROBE,
    limits,
    width: source.width * MAGNIFY_PROBE,
  });

  const rendered = await renderImage({
    bytes: fileData,
    maxBytes: MAX_RENDERED_BYTES,
    region: source,
    signal,
    target,
  });

  if (rendered.state === "unavailable") {
    return executeError(FFMPEG_UNAVAILABLE_NOTE);
  }

  if (rendered.state === "failed") {
    return executeError(
      "Could not render that region of the image. Try a larger region.",
    );
  }

  const used = { x1: left, x2: right, y1: top, y2: bottom };

  return ok({
    // Carried only when clamping moved a corner, so the result can lead with
    // the correction rather than echo the rectangle it settled on. A model
    // working in the file's pixel space instead of the view's gets back a real
    // picture of somewhere it did not ask about, and an echo of the rectangle
    // used reads as agreement rather than as the disagreement it is.
    asked:
      asked.x1 === left &&
      asked.x2 === right &&
      asked.y1 === top &&
      asked.y2 === bottom
        ? undefined
        : asked,
    region: used,
    rendered: rendered.image,
    state: "cropped" as const,
  });
}

/**
 * Name the pixel space the model is looking at.
 *
 * Without this the model sees a picture and no idea how big it is, so any
 * position it reasons about is a guess at a scale it was never told. When the
 * file is larger than the preview, both numbers matter: the file's because that
 * is what still exists on disk and what a crop script would be written against,
 * and the view's because that is what the model's eyes are actually on.
 *
 * The view comes first, and the file's size is named as a property of the file
 * rather than of the picture. A model reaching for a coordinate takes the first
 * pair of numbers it read, so which one leads decides which space its rectangles
 * land in -- the dominant aiming error was two sizes stated in the other order.
 */
export function describeImageSize(output: {
  height?: number;
  region?: RegionInput;
  regionIgnored?: "no-place" | "whole-image";
  renderedHeight?: number;
  renderedWidth?: number;
  requestedRegion?: RegionInput;
  viewHeight?: number;
  viewWidth?: number;
  width?: number;
}) {
  const {
    height,
    region,
    regionIgnored,
    renderedHeight,
    renderedWidth,
    requestedRegion,
    viewHeight,
    viewWidth,
    width,
  } = output;
  if (width === undefined || height === undefined) {
    return "";
  }
  const downscaled =
    viewWidth !== undefined &&
    viewHeight !== undefined &&
    (viewWidth !== width || viewHeight !== height);
  const space = downscaled
    ? `${viewWidth}x${viewHeight}`
    : `${width}x${height}`;
  const size = downscaled
    ? ` (shown to you at ${viewWidth}x${viewHeight} px; the file on disk is ${width}x${height})`
    : ` (${width}x${height} px)`;

  // A rectangle that could not be honored. Said at the moment it arrives, and
  // said as a correction, because the alternative is a whole image returned
  // with nothing to distinguish it from the crop that was asked for.
  if (regionIgnored && requestedRegion) {
    const asked = describeRegion(requestedRegion);
    return [
      size,
      ` -- the region ${asked} you asked for `,
      regionIgnored === "whole-image"
        ? "covers the whole image, so there is nothing in it to magnify"
        : "is too small to be a place on the image",
      `. This is the whole image; to magnify part of it, give a smaller rectangle in that ${space} space`,
    ].join("");
  }

  if (
    region &&
    downscaled &&
    renderedWidth !== undefined &&
    renderedHeight !== undefined
  ) {
    return [
      ` -- region ${describeRegion(region)}`,
      ` of the ${viewWidth}x${viewHeight} view,`,
      ` cropped from the ${width}x${height} original`,
      ` and magnified to ${renderedWidth}x${renderedHeight}`,
      describeClamp({ requestedRegion, space }),
    ].join("");
  }

  if (region && renderedWidth !== undefined && renderedHeight !== undefined) {
    return [
      ` -- region ${describeRegion(region)}`,
      ` of the ${width}x${height} image,`,
      ` magnified to ${renderedWidth}x${renderedHeight}`,
      describeClamp({ requestedRegion, space }),
    ].join("");
  }

  const detailNote = downscaled
    ? `. Small text and closely spaced lines may not survive at that size; read it again with a \`region\` to magnify part of it. A region's corners are pixels in that ${space} space, not in the file's larger one`
    : "";

  return `${size}${detailNote}`;
}

// SVG is markup, so it reads as text rather than as pixels.
export function isReadableImage(mimeType: string) {
  return mimeType.startsWith("image/") && mimeType !== "image/svg+xml";
}

/**
 * The bytes the model is shown, and the size those bytes actually are.
 *
 * `view` is measured from what came back, never assumed from what was asked for,
 * because the whole coordinate contract rests on the announced pixel space
 * matching the pixels sent.
 *
 * An image already inside the budget is passed through byte for byte. That is
 * worth keeping deliberately: re-encoding it would soften exactly the hairlines
 * and small text a region read exists to make legible, and there is nothing to
 * gain when the file is already the size the model will see.
 *
 * `format: "jpeg"` re-encodes anything that is not already a JPEG, inside the
 * budget or not (`renderImage` says at what quality).
 */
export async function previewImage({
  fileData,
  format = "png",
  signal,
  size,
  target,
}: {
  fileData: Buffer;
  format?: "jpeg" | "png";
  signal: AbortSignal;
  size: ImageSize & { mediaType?: string };
  target: ImageSize;
}) {
  const { mediaType } = size;
  const withinBudget =
    target.width === size.width && target.height === size.height;

  if (
    mediaType !== undefined &&
    SUPPORTED_IMAGE_FORMATS.includes(mediaType) &&
    (format === "png" || mediaType === "image/jpeg") &&
    withinBudget &&
    fileData.byteLength <= MAX_RENDERED_BYTES
  ) {
    return ok({
      bytes: fileData,
      mediaType,
      view: { height: size.height, width: size.width },
    });
  }

  const rendered = await renderImage({
    bytes: fileData,
    format,
    maxBytes: MAX_RENDERED_BYTES,
    signal,
    target,
  });

  if (rendered.state === "unavailable") {
    // Nothing is wrong with the file, so refusing to show it would be the wrong
    // answer. Send it as it is and let the provider do the downscale we would
    // have done. What is lost is the coordinate contract, not the picture: the
    // view is reported as the file's own size, which stops the text claiming a
    // pixel space nobody produced, and a region read says so outright.
    if (
      mediaType !== undefined &&
      SUPPORTED_IMAGE_FORMATS.includes(mediaType) &&
      fileData.byteLength <= MAX_RENDERED_BYTES
    ) {
      return ok({
        bytes: fileData,
        mediaType,
        view: { height: size.height, width: size.width },
      });
    }
    return executeError(FFMPEG_UNAVAILABLE_NOTE);
  }

  if (rendered.state === "failed") {
    // The header parsed, which is how the size above was known, and the pixels
    // still would not decode. Truncation is caught before this, so what reaches
    // here is a TIFF ffmpeg would show as black (`isTiffReadBlack`), or damage
    // somewhere inside an otherwise complete file.
    //
    // Deliberately reports rather than forbids. What is known for certain is
    // narrow -- one decoder failed at one target size -- and that is not enough
    // to rule out a partial decode, a different tool, or a format quirk. The
    // ceiling on how long the agent may pursue that belongs to the agent, and
    // where the harness does know an attempt is futile it says so instead
    // (`truncated-image` in read-file.ts).
    return executeError(
      [
        "Could not decode the pixel data in this image: its header reads correctly",
        "and ffmpeg could not render it. A TIFF compressed as a JPEG or stored in",
        "tiles is one ffmpeg cannot read: convert it to PNG with Pillow and read",
        "that. Any other file is likely damaged somewhere after the header.",
        "Salvaging part of it may be possible depending on the format; if it is",
        "not, reading this file again gives the same answer.",
      ].join(" "),
    );
  }

  // Read back off the encoded result rather than trusting the size it was asked
  // for. Same principle as the rest of this function, applied one level down.
  const measured = measureImage(rendered.image.bytes);

  return ok({
    bytes: rendered.image.bytes,
    mediaType: rendered.image.mediaType,
    view: {
      height: measured?.height ?? rendered.image.height,
      width: measured?.width ?? rendered.image.width,
    },
  });
}

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

/**
 * Say that the picture is not the one that was asked for.
 *
 * Trimming a rectangle to the edges of the image is right for the corner it
 * overhangs by a pixel and wrong to pass over in silence for the rest: a model
 * working in the file's pixel space rather than the view's asks for the left
 * half and is handed the full width, which is a different picture of the same
 * image and reads as a confirmed answer. Naming the space it overran is what
 * recovers the coordinates on the next attempt.
 */
function describeClamp({
  requestedRegion,
  space,
}: {
  requestedRegion?: RegionInput;
  space: string;
}) {
  if (!requestedRegion) {
    return "";
  }
  return [
    `. This is not the rectangle you asked for: ${describeRegion(requestedRegion)}`,
    ` runs outside the ${space} space the image was shown to you in,`,
    " so it was trimmed to fit",
  ].join("");
}

function describeRegion(region: RegionInput) {
  return `(${region.x1},${region.y1})-(${region.x2},${region.y2})`;
}
