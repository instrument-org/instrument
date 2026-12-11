import type { Pixels } from "./white-tile-cutout.ts";

/**
 * Where an icon's ink is inside its image, as fractions of the image's
 * square: the box around every pixel at least a quarter opaque, and how much
 * of that box the ink covers.
 */
export type IconInk = {
  height: number;
  /** Share of the ink light enough to read on a dark plate. */
  light: number;
  /**
   * The ink's outline over the box's area: about 1 for a square, 0.94 for a
   * Mac app's squircle, 0.79 for a circle, less for a glyph. A hole the ink
   * closes all the way around counts as ink where the ink is mostly tile
   * (`TILE_INK_SHARE`), so a tile with its logo cut through it (Trello's
   * board) measures as the tile.
   */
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

/** The side of the square an icon is drawn into to measure its ink. */
export const INK_SAMPLE_SIDE = 64;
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
 * The ink of an icon drawn into a square as `object-fit: contain` draws it,
 * straight alpha. Undefined for one with nothing opaque in it.
 */
export function inkOf({ data, height, width }: Pixels): IconInk | undefined {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let inked = 0;
  let lit = 0;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = (row * width + column) * 4;
      if ((data[at + 3] ?? 0) > INK_ALPHA) {
        inked++;
        if (
          0.2126 * (data[at] ?? 0) +
            0.7152 * (data[at + 1] ?? 0) +
            0.0722 * (data[at + 2] ?? 0) >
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
  const inkWidth = right - left + 1;
  const inkHeight = bottom - top + 1;
  // Three places are past what a 64px sample can tell apart.
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    height: round(inkHeight / height),
    light: round(lit / inked),
    solidity: round(
      outlined(inked, enclosedHoles({ data, height, width }, inked)) /
        (inkWidth * inkHeight),
    ),
    width: round(inkWidth / width),
    x: round(left / width),
    y: round(top / height),
  };
}

/**
 * Share of an outline its ink has to cover for the holes in it to count as
 * ink: a tile with a logo cut through it passes, while a frame or an outlined
 * letter, mostly hole, stays a glyph.
 */
const TILE_INK_SHARE = 0.75;

/** The pixels an ink's outline covers: its ink, and its holes where the ink is mostly tile. */
function outlined(inked: number, holes: number): number {
  return inked >= TILE_INK_SHARE * (inked + holes) ? inked + holes : inked;
}

/**
 * How many pixels with no ink the ink closes all the way around: no path
 * through other pixels with no ink, side to side, reaches them from the
 * image's edge.
 */
function enclosedHoles({ data, height, width }: Pixels, inked: number): number {
  const isInk = (at: number) => (data[at * 4 + 3] ?? 0) > INK_ALPHA;
  const reached = new Uint8Array(width * height);
  const queue: number[] = [];
  const reach = (at: number) => {
    if (reached[at] === 0 && !isInk(at)) {
      reached[at] = 1;
      queue.push(at);
    }
  };
  for (let column = 0; column < width; column++) {
    reach(column);
    reach((height - 1) * width + column);
  }
  for (let row = 0; row < height; row++) {
    reach(row * width);
    reach(row * width + width - 1);
  }
  let open = 0;
  for (let next = 0; next < queue.length; next++) {
    const at = queue[next] ?? 0;
    open++;
    const column = at % width;
    if (column > 0) reach(at - 1);
    if (column < width - 1) reach(at + 1);
    if (at >= width) reach(at - width);
    if (at < (height - 1) * width) reach(at + width);
  }
  return width * height - inked - open;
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
export function plateFit(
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
