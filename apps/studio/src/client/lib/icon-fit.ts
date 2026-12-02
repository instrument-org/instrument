import {
  type CSSProperties,
  type SyntheticEvent,
  useSyncExternalStore,
} from "react";

/**
 * Where an icon's ink is inside its image, as fractions of the image's
 * square: the box around every pixel at least a quarter opaque, and how much
 * of that box the ink covers.
 */
export type IconInk = {
  height: number;
  /** Share of the ink light enough to read on a dark plate. */
  light: number;
  /** Ink over the box's area: about 1 for a square, 0.94 for a Mac app's squircle, 0.79 for a circle, less for a glyph. */
  solidity: number;
  width: number;
  x: number;
  y: number;
};

/** The side the ink of a square plate (a square, a Mac app's squircle) is drawn at, as a share of the box. */
const PLATE_SIDE = 0.92;
/** A round plate's: a circle reads smaller than a square of the same side. */
const ROUND_PLATE_SIDE = 0.96;
/**
 * A glyph's ink takes the area of a square this share of the box, so a wide
 * mark is drawn wider than a square one, never past the box.
 */
const GLYPH_SIDE = 0.84;

/**
 * What an icon's ink is the shape of: a full-bleed square (App Store art,
 * which iOS rounds itself), a square with corners of its own (a Mac app's
 * squircle, a rounded favicon), a circle, or a glyph with ground around it.
 */
export type IconShape = "glyph" | "round" | "rounded" | "square";

/** Ink over its box's area past which a square's corners are its own, unrounded. */
const SQUARE_SOLIDITY = 0.985;

export function iconShapeOf(ink: IconInk): IconShape {
  if (Math.abs(ink.width - ink.height) >= 0.06) {
    return "glyph";
  }
  return ink.solidity > SQUARE_SOLIDITY
    ? "square"
    : ink.solidity > 0.88
      ? "rounded"
      : ink.solidity > 0.74
        ? "round"
        : "glyph";
}

/** Whether the ink is a plate of its own: a full-bleed square, or a square with corners of its own. */
function isPlateInk(ink: IconInk): boolean {
  const shape = iconShapeOf(ink);
  return shape === "square" || shape === "rounded";
}

/**
 * How an icon is drawn so every kind reads the same size in one box: a Mac
 * app's icon loses the margin it carries around its squircle, a mark padded
 * inside its own file loses the padding, and a full-bleed square comes in a
 * little, since a plate reads larger than a glyph of the same extent. Undefined
 * for an image with no ink.
 */
export function iconFit(
  ink: IconInk,
): undefined | { scale: number; x: number; y: number } {
  const longest = Math.max(ink.width, ink.height);
  if (longest <= 0) {
    return undefined;
  }
  const shape = iconShapeOf(ink);
  const scale = isPlateInk(ink)
    ? PLATE_SIDE / longest
    : shape === "round"
      ? ROUND_PLATE_SIDE / longest
      : Math.min(GLYPH_SIDE / Math.sqrt(ink.width * ink.height), 1 / longest);
  return {
    scale,
    x: (0.5 - (ink.x + ink.width / 2)) * scale,
    y: (0.5 - (ink.y + ink.height / 2)) * scale,
  };
}

const SAMPLE_SIZE = 64;
/** The luma, of 255, past which a pixel of ink reads on a dark plate. */
const LIGHT_INK = 110;
/** Share of an icon's ink that has to be light for it to sit on a dark plate. */
const LIGHT_SHARE = 0.25;

/** Whether an icon's ink reads on a dark plate, or would sink into it. */
export function readsOnDark(ink: IconInk): boolean {
  return ink.light >= LIGHT_SHARE;
}
const INK_ALPHA = 64;

/**
 * The ink of an image that has loaded, drawn into its square as `object-fit:
 * contain` draws it. Undefined when its pixels cannot be read: an image from
 * another origin with no CORS answer, or one with nothing opaque in it.
 */
function measureIconInk(image: HTMLImageElement): IconInk | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return undefined;
  }
  // An SVG with only a viewBox has no natural size; it fills the square.
  const naturalWidth = image.naturalWidth || 1;
  const naturalHeight = image.naturalHeight || 1;
  const fit = SAMPLE_SIZE / Math.max(naturalWidth, naturalHeight);
  const drawnWidth = naturalWidth * fit;
  const drawnHeight = naturalHeight * fit;
  let pixels: Uint8ClampedArray;
  try {
    context.drawImage(
      image,
      (SAMPLE_SIZE - drawnWidth) / 2,
      (SAMPLE_SIZE - drawnHeight) / 2,
      drawnWidth,
      drawnHeight,
    );
    pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  } catch {
    return undefined;
  }
  let left = SAMPLE_SIZE;
  let top = SAMPLE_SIZE;
  let right = -1;
  let bottom = -1;
  let inked = 0;
  let lit = 0;
  for (let row = 0; row < SAMPLE_SIZE; row++) {
    for (let column = 0; column < SAMPLE_SIZE; column++) {
      const at = (row * SAMPLE_SIZE + column) * 4;
      if ((pixels[at + 3] ?? 0) > INK_ALPHA) {
        inked++;
        if (
          0.2126 * (pixels[at] ?? 0) +
            0.7152 * (pixels[at + 1] ?? 0) +
            0.0722 * (pixels[at + 2] ?? 0) >
          LIGHT_INK
        ) {
          lit++;
        }
        left = Math.min(left, column);
        right = Math.max(right, column);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
      }
    }
  }
  if (inked === 0) {
    return undefined;
  }
  const width = right - left + 1;
  const height = bottom - top + 1;
  return {
    height: height / SAMPLE_SIZE,
    light: lit / inked,
    solidity: inked / (width * height),
    width: width / SAMPLE_SIZE,
    x: left / SAMPLE_SIZE,
    y: top / SAMPLE_SIZE,
  };
}

/**
 * Each icon's ink by its address, measured the first time it loads anywhere
 * and kept for the session, so the second place to draw it draws it fitted
 * from the start. Null for one whose pixels could not be read, drawn as it is.
 */
const inks = new Map<string, IconInk | null>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The side a glyph's ink takes on a white plate, as a share of the plate. */
const ON_PLATE_SIDE = 0.6;
/** The most of the plate a long, thin glyph's ink spans. */
const ON_PLATE_LONGEST = 0.72;

/**
 * How an icon is drawn where it sits on a plate: one that is a plate of its
 * own (a full-bleed square, a Mac app's squircle) fills the box edge to
 * edge in place of the plate, and any other sits on a white plate with the
 * area of a square `ON_PLATE_SIDE` of it.
 */
function plateFit(
  ink: IconInk,
): undefined | { scale: number; x: number; y: number } {
  const longest = Math.max(ink.width, ink.height);
  if (longest <= 0) {
    return undefined;
  }
  const scale = isPlateInk(ink)
    ? 1 / longest
    : Math.min(
        ON_PLATE_SIDE / Math.sqrt(ink.width * ink.height),
        ON_PLATE_LONGEST / longest,
      );
  return {
    scale,
    x: (0.5 - (ink.x + ink.width / 2)) * scale,
    y: (0.5 - (ink.y + ink.height / 2)) * scale,
  };
}

/**
 * Fits the `<img>` it is spread on to its ink: `iconFit`, or `plateFit` for
 * one drawn on a white plate (`onPlate`). The image is fetched with CORS so
 * its pixels can be read, and stays hidden from its load until it is
 * measured, so it never shows unfitted first. `src` undefined fits nothing.
 * `shape` is the ink's (`iconShapeOf`) once it is measured, and null for an
 * image whose pixels could not be read.
 */
export function useIconFit(
  src: string | undefined,
  {
    onPlate = false,
    scheme,
  }: {
    onPlate?: boolean;
    /** The scheme an SVG carrying a half for each is drawn in, measured apart. */
    scheme?: "dark" | "light";
  } = {},
): {
  className: string | undefined;
  crossOrigin: "anonymous";
  ink: IconInk | null | undefined;
  shape: IconShape | null | undefined;
  onLoad: (event: SyntheticEvent<HTMLImageElement>) => void;
  style: CSSProperties | undefined;
} {
  const key = src === undefined ? undefined : scheme ? `${src} ${scheme}` : src;
  const ink = useSyncExternalStore(subscribe, () =>
    key === undefined ? null : inks.get(key),
  );
  const fit = ink ? (onPlate ? plateFit(ink) : iconFit(ink)) : undefined;
  return {
    className: ink === undefined ? "opacity-0" : undefined,
    crossOrigin: "anonymous",
    ink,
    shape: ink ? iconShapeOf(ink) : ink,
    onLoad: (event) => {
      if (key === undefined || inks.has(key)) {
        return;
      }
      inks.set(key, measureIconInk(event.currentTarget) ?? null);
      for (const listener of listeners) {
        listener();
      }
    },
    style: fit
      ? {
          transform: `translate(${fit.x * 100}%, ${fit.y * 100}%) scale(${fit.scale})`,
        }
      : undefined,
  };
}
