import { useEffect, useSyncExternalStore } from "react";

/** An image as its pixels, four bytes each, straight alpha. */
export type Pixels = {
  data: Uint8ClampedArray;
  height: number;
  width: number;
};

/** The dark plate an icon sits on (`gray-800`), as sRGB bytes. */
const DARK_PLATE = [41, 37, 36];
/** The lowest a white tile's every channel goes; a tile darker in any is a color, the brand's own. */
const WHITE_GROUND = 225;
/** How far a pixel of the tile strays from its color and still counts as the tile. */
const GROUND_SPREAD = 8;
/** How far from the tile's color a pixel is all logo; between the two it is the logo's soft edge. */
const LOGO_FROM_GROUND = 96;
/** Contrast with the dark plate a pixel needs to be seen on it. */
const SEEN_ON_DARK = 1.5;
/** Share of the logo that has to be seen on the dark plate for it to sit there. */
const SEEN_SHARE = 0.5;
/** The longest side an icon is cut at. */
const CUT_SIDE = 256;

const LINEAR = Float64Array.from({ length: 256 }, (_, byte) => {
  const part = byte / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
});

function luminance(red: number, green: number, blue: number) {
  return (
    0.2126 * (LINEAR[red] ?? 0) +
    0.7152 * (LINEAR[green] ?? 0) +
    0.0722 * (LINEAR[blue] ?? 0)
  );
}

function distance(data: Uint8ClampedArray, at: number, color: number[]) {
  return Math.max(
    ...[0, 1, 2].map((channel) =>
      Math.abs((data[at + channel] ?? 0) - (color[channel] ?? 0)),
    ),
  );
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** The box around every pixel that is not clear. */
function boxOf({ data, height, width }: Pixels) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) >= 24) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return { bottom, left, right, top };
}

/**
 * The white an icon's tile is, read along the middle of its box's sides,
 * clear of rounded corners; undefined unless that stretch is one solid,
 * near-white color.
 */
function whiteGroundOf(pixels: Pixels): number[] | undefined {
  const { data, width } = pixels;
  const { bottom, left, right, top } = boxOf(pixels);
  if (right < left) return undefined;
  const insetX = Math.floor((right - left + 1) * 0.3);
  const insetY = Math.floor((bottom - top + 1) * 0.3);
  const ring: number[] = [];
  for (let x = left + insetX; x <= right - insetX; x += 1) {
    ring.push((top * width + x) * 4, (bottom * width + x) * 4);
  }
  for (let y = top + insetY; y <= bottom - insetY; y += 1) {
    ring.push((y * width + left) * 4, (y * width + right) * 4);
  }
  if (ring.length === 0) return undefined;
  const solid = ring.filter((at) => (data[at + 3] ?? 0) >= 240);
  if (solid.length < ring.length * 0.95) return undefined;
  const color = [0, 1, 2].map((channel) =>
    median(solid.map((at) => data[at + channel] ?? 0)),
  );
  if (color.some((channel) => channel < WHITE_GROUND)) return undefined;
  const flat = solid.filter((at) => distance(data, at, color) <= GROUND_SPREAD);
  return flat.length < solid.length * 0.95 ? undefined : color;
}

/**
 * The icon with its white tile made clear: every pixel of the tile's color
 * reached from the edge, with the logo's soft edge kept soft. White inside
 * the logo stays.
 */
function cleared({ data, height, width }: Pixels, ground: number[]): Pixels {
  const out = new Uint8ClampedArray(data);
  const isGround = (at: number) =>
    (data[at + 3] ?? 0) < 24 || distance(data, at, ground) < LOGO_FROM_GROUND;
  const seen = new Uint8Array(width * height);
  const next: number[] = [];
  const visit = (x: number, y: number) => {
    const index = y * width + x;
    if (seen[index] || !isGround(index * 4)) return;
    seen[index] = 1;
    next.push(index);
  };
  for (let x = 0; x < width; x += 1) {
    visit(x, 0);
    visit(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    visit(0, y);
    visit(width - 1, y);
  }
  for (let index = next.pop(); index !== undefined; index = next.pop()) {
    const x = index % width;
    const y = (index - x) / width;
    if (x > 0) visit(x - 1, y);
    if (x < width - 1) visit(x + 1, y);
    if (y > 0) visit(x, y - 1);
    if (y < height - 1) visit(x, y + 1);
    const at = index * 4;
    const keep = Math.min(
      1,
      Math.max(
        0,
        (distance(data, at, ground) - GROUND_SPREAD) /
          (LOGO_FROM_GROUND - GROUND_SPREAD),
      ),
    );
    out[at + 3] = (data[at + 3] ?? 0) * keep;
    if (keep === 0) continue;
    // The color the logo's edge had before it was blended into the tile.
    for (const channel of [0, 1, 2]) {
      const from = ground[channel] ?? 0;
      out[at + channel] = from + ((data[at + channel] ?? 0) - from) / keep;
    }
  }
  return { data: out, height, width };
}

/** Share of the painted pixels, each counted by its opacity, seen on the dark plate. */
function seenOnDark({ data }: Pixels) {
  const under = luminance(
    DARK_PLATE[0] ?? 0,
    DARK_PLATE[1] ?? 0,
    DARK_PLATE[2] ?? 0,
  );
  let painted = 0;
  let seen = 0;
  for (let at = 0; at < data.length; at += 4) {
    const opacity = (data[at + 3] ?? 0) / 255;
    if (opacity === 0) continue;
    painted += opacity;
    const shown = [0, 1, 2].map((channel) =>
      Math.round(
        (data[at + channel] ?? 0) * opacity +
          (DARK_PLATE[channel] ?? 0) * (1 - opacity),
      ),
    );
    const over = luminance(shown[0] ?? 0, shown[1] ?? 0, shown[2] ?? 0);
    if (
      (Math.max(over, under) + 0.05) / (Math.min(over, under) + 0.05) >=
      SEEN_ON_DARK
    ) {
      seen += opacity;
    }
  }
  return painted === 0 ? 0 : seen / painted;
}

/**
 * An icon drawn on a white tile (App Store art, a favicon on a white square)
 * as its logo alone, to sit on a dark plate. Undefined for an icon whose
 * ground is clear or a color (the brand's own tile), whose logo fills the
 * tile or barely shows, or whose logo would not be seen on the dark plate.
 */
export function whiteTileCutout(pixels: Pixels): Pixels | undefined {
  const ground = whiteGroundOf(pixels);
  if (!ground) return undefined;
  const logo = cleared(pixels, ground);
  const { bottom, left, right, top } = boxOf(pixels);
  const area = (right - left + 1) * (bottom - top + 1);
  let painted = 0;
  for (let at = 3; at < logo.data.length; at += 4) {
    painted += (logo.data[at] ?? 0) / 255;
  }
  const cover = painted / area;
  if (cover > 0.75 || cover < 0.05) return undefined;
  return seenOnDark(logo) >= SEEN_SHARE ? logo : undefined;
}

/**
 * Each icon's cutout by its address, made the first time a dark plate asks
 * for it and kept for the session as an object URL; null for an icon with
 * none.
 */
const cutouts = new Map<string, string | null>();
/** Icons whose cutout is being made. */
const making = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function settle(src: string, url: string | null) {
  making.delete(src);
  cutouts.set(src, url);
  for (const listener of listeners) {
    listener();
  }
}

async function cutoutOf(src: string): Promise<string | null> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  // An SVG with only a viewBox has no natural size; it is cut at full size.
  const natural = Math.max(image.naturalWidth, image.naturalHeight);
  const scale = natural > 0 ? Math.min(1, CUT_SIDE / natural) : 1;
  const width = Math.round((image.naturalWidth || CUT_SIDE) * scale);
  const height = Math.round((image.naturalHeight || CUT_SIDE) * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  const logo = whiteTileCutout({
    data: context.getImageData(0, 0, width, height).data,
    height,
    width,
  });
  if (!logo) return null;
  const drawn = context.createImageData(width, height);
  drawn.data.set(logo.data);
  context.putImageData(drawn, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/png");
  });
  return blob ? URL.createObjectURL(blob) : null;
}

/**
 * The icon at `src` as its logo cut from its white tile (`whiteTileCutout`):
 * undefined while it is made, null where it has none. `src` undefined asks
 * for none.
 */
export function useWhiteTileCutout(
  src: string | undefined,
): string | null | undefined {
  const cutout = useSyncExternalStore(subscribe, () =>
    src === undefined ? null : cutouts.get(src),
  );
  useEffect(() => {
    if (src === undefined || cutouts.has(src) || making.has(src)) return;
    making.add(src);
    cutoutOf(src).then(
      (url) => {
        settle(src, url);
      },
      () => {
        settle(src, null);
      },
    );
  }, [src]);
  return cutout;
}
