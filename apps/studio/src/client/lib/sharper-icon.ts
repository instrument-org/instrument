import { useEffect, useState } from "react";

/**
 * A larger copy of an icon, for a place that draws it bigger than a tab does.
 * A page names a 16 or 32 pixel icon, which a large tile stretches to twice
 * that or more; the site's kept icon or the icon service's is often larger.
 *
 * One stands in only when it is the same picture, compared at a few pixels,
 * so a page's own icon (an account's logo, an unread count) is never traded
 * for the site's generic one. On the icons kept on one Mac, copies of one
 * site's icon differed by at most 0.07 and different sites' by at least 0.2.
 */
const SAME_PICTURE_MAX_DIFFERENCE = 0.12;

/** The side, in pixels, each picture is compared at. */
const COMPARED_SIDE = 8;
/** The side each picture is drawn at to find where its ink is. */
const DRAWN_SIDE = 32;
/** The alpha below which a pixel counts as background when finding the ink. */
const INK_ALPHA = 40;

/** What has been decided per icon, so a tile drawn again draws the copy at once. */
const decided = new Map<string, string>();

/**
 * The address to draw an icon from at `side` pixels: `src`, or the largest
 * of `alternates` that is the same picture and larger, once that is known.
 * An icon already as large as `side`, or one drawn from vectors, is kept.
 */
export function useSharperIcon(
  src: string | undefined,
  alternates: readonly string[],
  side: number,
): string | undefined {
  // The effect runs on the addresses rather than the array, which a caller
  // builds again on every render.
  const key =
    src === undefined ? undefined : JSON.stringify([src, alternates, side]);
  const [found, setFound] = useState<{ key: string; src: string }>();
  useEffect(() => {
    if (key === undefined || decided.has(key)) {
      return;
    }
    const [asked, others, drawnSide] = JSON.parse(key) as [
      string,
      string[],
      number,
    ]; // The key is the JSON of exactly that tuple, written above.
    let isCurrent = true;
    void sharperOf(asked, others, drawnSide).then((chosen) => {
      decided.set(key, chosen);
      if (isCurrent) {
        setFound({ key, src: chosen });
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [key]);
  if (key === undefined) {
    return undefined;
  }
  return decided.get(key) ?? (found?.key === key ? found.src : src);
}

export async function sharperOf(
  src: string,
  alternates: readonly string[],
  side: number,
): Promise<string> {
  const base = await loaded(src);
  // A vector icon reads its natural size as 0 or as whatever it declares;
  // either way it draws sharp at any size.
  if (!base || base.naturalWidth === 0 || base.naturalWidth >= side) {
    return src;
  }
  const basePicture = pictureOf(base);
  if (!basePicture) {
    return src;
  }
  const larger = (
    await Promise.all(
      alternates
        .filter((alternate) => alternate !== src)
        .map(async (alternate) => ({
          image: await loaded(alternate),
          src: alternate,
        })),
    )
  )
    .filter(
      (candidate): candidate is { image: HTMLImageElement; src: string } =>
        candidate.image !== undefined &&
        candidate.image.naturalWidth > base.naturalWidth,
    )
    .toSorted((a, b) => b.image.naturalWidth - a.image.naturalWidth);
  for (const candidate of larger) {
    const picture = pictureOf(candidate.image);
    if (picture && isSamePicture(basePicture, picture)) {
      return candidate.src;
    }
  }
  return src;
}

async function loaded(src: string): Promise<HTMLImageElement | undefined> {
  const image = new Image();
  // The icon routes answer with CORS, so a canvas may read the pixels.
  image.crossOrigin = "anonymous";
  image.src = src;
  try {
    await image.decode();
    return image;
  } catch {
    return undefined;
  }
}

/**
 * A picture's ink, cropped to where it is and shrunk to a few pixels over a
 * mid gray, so copies of one icon at different sizes, padded differently,
 * come out alike. Undefined where the pixels can't be read.
 */
function pictureOf(image: HTMLImageElement): Uint8ClampedArray | undefined {
  const drawn = new OffscreenCanvas(DRAWN_SIDE, DRAWN_SIDE);
  const drawnContext = drawn.getContext("2d", { willReadFrequently: true });
  if (!drawnContext) {
    return undefined;
  }
  drawnContext.imageSmoothingQuality = "high";
  drawnContext.drawImage(image, 0, 0, DRAWN_SIDE, DRAWN_SIDE);
  let pixels: Uint8ClampedArray;
  try {
    pixels = drawnContext.getImageData(0, 0, DRAWN_SIDE, DRAWN_SIDE).data;
  } catch {
    return undefined;
  }
  const { height, left, top, width } = inkBounds(pixels, DRAWN_SIDE);
  const compared = new OffscreenCanvas(COMPARED_SIDE, COMPARED_SIDE);
  const comparedContext = compared.getContext("2d", {
    willReadFrequently: true,
  });
  if (!comparedContext) {
    return undefined;
  }
  comparedContext.fillStyle = "rgb(128 128 128)";
  comparedContext.fillRect(0, 0, COMPARED_SIDE, COMPARED_SIDE);
  comparedContext.imageSmoothingQuality = "high";
  comparedContext.drawImage(
    drawn,
    left,
    top,
    width,
    height,
    0,
    0,
    COMPARED_SIDE,
    COMPARED_SIDE,
  );
  return comparedContext.getImageData(0, 0, COMPARED_SIDE, COMPARED_SIDE).data;
}

/** The box around a square picture's pixels that aren't background; the whole picture where all are. */
function inkBounds(pixels: Uint8ClampedArray, side: number) {
  let left = side;
  let top = side;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if ((pixels[(y * side + x) * 4 + 3] ?? 0) > INK_ALPHA) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < 0) {
    return { height: side, left: 0, top: 0, width: side };
  }
  return {
    height: bottom - top + 1,
    left,
    top,
    width: right - left + 1,
  };
}

/** Whether two pictures from `pictureOf` are one icon: their color channels differ by little on average. */
function isSamePicture(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  let difference = 0;
  let channels = 0;
  for (let index = 0; index < a.length; index++) {
    // Alpha is left out: both were drawn over the same opaque gray.
    if (index % 4 === 3) {
      continue;
    }
    difference += Math.abs((a[index] ?? 0) - (b[index] ?? 0));
    channels++;
  }
  return (
    channels > 0 && difference / channels / 255 <= SAME_PICTURE_MAX_DIFFERENCE
  );
}
