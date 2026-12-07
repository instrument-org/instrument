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
/** How far a pixel of the tile strays from its color and still counts as the tile, a hairline drawn around it included. */
const GROUND_SPREAD = 16;
/** How far inside the tile's box its color is read, past the hairline some App Store art draws at its edge. */
const EDGE_INSET = 0.04;
/** Share of its box a part of the logo fills, its white inside counted, past which it is a badge (a disc, a rounded square) whose white is drawn on purpose. */
const BADGE_SOLIDITY = 0.6;
/** Share of the whole logo's box a badge's box takes at least, so a round letter ("o") is not one. */
const BADGE_SHARE = 0.25;
/** Share of the image the white a logo closes in may take, past specks, before the icon stays on its tile. */
const CLOSED_IN_WHITE = 0.0005;
/** How far from the tile's color a pixel is all logo, where no logo color nearby says more. */
const LOGO_FROM_GROUND = 96;
/** How near, in pixels, the logo's own color is looked for to unblend its edge from the tile. */
const EDGE_REACH = 2;
/** Contrast with the dark plate a pixel needs to be seen on it. */
const SEEN_ON_DARK = 1.5;
/** Share of the logo that has to be seen on the dark plate for it to sit there. */
const SEEN_SHARE = 0.5;
/** Share of the logo's outline that can sink into the dark plate, as a dark word beside a bright mark would, before it stays on its tile. */
const UNSEEN_OUTLINE = 0.08;
/** Share of each side of the image a tile spans; less is a Mac app's squircle with a margin and a shadow, drawn as it is. */
const FULL_BLEED = 0.97;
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
  const box = boxOf(pixels);
  if (box.right < box.left) return undefined;
  const edgeX = Math.round((box.right - box.left + 1) * EDGE_INSET);
  const edgeY = Math.round((box.bottom - box.top + 1) * EDGE_INSET);
  const left = box.left + edgeX;
  const right = box.right - edgeX;
  const top = box.top + edgeY;
  const bottom = box.bottom - edgeY;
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
 * reached from the edge, with the logo's soft edge kept soft. Undefined when
 * the logo closes in white of its own (a letter's counter, a gap between
 * letters), which can't be cleared cleanly and would show as white on the
 * dark plate. White inside a badge is fine: a part of the logo that fills
 * most of its own box, its white counted (`BADGE_SOLIDITY`), as a disc or a
 * rounded square with a white figure on it does.
 */
function cleared(
  { data, height, width }: Pixels,
  ground: number[],
): Pixels | undefined {
  const out = new Uint8ClampedArray(data);
  const isGround = (at: number) =>
    (data[at + 3] ?? 0) < 24 || distance(data, at, ground) < LOGO_FROM_GROUND;
  // How far the logo's own color is from the tile near each pixel: the
  // farthest within `EDGE_REACH`, so an edge blended into the tile is
  // unblended against the ink beside it. Never nearer than
  // `LOGO_FROM_GROUND`, so a faint shadow beside no ink still fades.
  const inkNear = (index: number) => {
    const x = index % width;
    const y = (index - x) / width;
    let farthest = 0;
    for (let dy = -EDGE_REACH; dy <= EDGE_REACH; dy += 1) {
      for (let dx = -EDGE_REACH; dx <= EDGE_REACH; dx += 1) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        farthest = Math.max(
          farthest,
          distance(data, (ny * width + nx) * 4, ground),
        );
      }
    }
    return farthest;
  };
  const clear = (index: number) => {
    const at = index * 4;
    const keep = Math.min(
      1,
      Math.max(
        0,
        (distance(data, at, ground) - GROUND_SPREAD) /
          (Math.max(inkNear(index), LOGO_FROM_GROUND) - GROUND_SPREAD),
      ),
    );
    out[at + 3] = (data[at + 3] ?? 0) * keep;
    if (keep === 0) return;
    // The color the logo's edge had before it was blended into the tile.
    for (const channel of [0, 1, 2]) {
      const from = ground[channel] ?? 0;
      out[at + channel] = from + ((data[at + channel] ?? 0) - from) / keep;
    }
  };
  /** Every pixel joined to `starts` through pixels `joins` takes, marked in `seen`. */
  const reach = (
    starts: number[],
    joins: (index: number) => boolean,
    seen: Uint8Array,
  ) => {
    const found: number[] = [];
    const next = starts.filter((index) => !seen[index] && joins(index));
    for (const index of next) seen[index] = 1;
    for (let index = next.pop(); index !== undefined; index = next.pop()) {
      found.push(index);
      const x = index % width;
      const y = (index - x) / width;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const near = ny * width + nx;
        if (seen[near] || !joins(near)) continue;
        seen[near] = 1;
        next.push(near);
      }
    }
    return found;
  };
  const edge: number[] = [];
  for (let x = 0; x < width; x += 1) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y += 1)
    edge.push(y * width, y * width + width - 1);
  const outside = new Uint8Array(width * height);
  const tile = reach(edge, (index) => isGround(index * 4), outside);
  for (const index of tile) clear(index);
  // The logo's rim, too far from the tile's color to be reached as part of
  // it but still blended into it.
  for (let index = 0; index < width * height; index += 1) {
    if (outside[index]) continue;
    const x = index % width;
    const y = (index - x) / width;
    if (
      (x > 0 && outside[index - 1]) ||
      (x < width - 1 && outside[index + 1]) ||
      (y > 0 && outside[index - width]) ||
      (y < height - 1 && outside[index + width])
    ) {
      clear(index);
    }
  }
  /** The area of the box around `pixels`. */
  const boxArea = (pixels: number[]) => {
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (const at of pixels) {
      const x = at % width;
      const y = (at - x) / width;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return Math.max(0, right - left + 1) * Math.max(0, bottom - top + 1);
  };
  const logoArea = boxArea(
    Array.from({ length: width * height }, (_, index) => index).filter(
      (index) => !outside[index],
    ),
  );
  // Each part of the logo, its closed-in white with it, and whether it is a
  // badge.
  const part = new Uint8Array(width * height);
  const isBadge = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    if (outside[index] || part[index]) continue;
    const pixels = reach([index], (near) => !outside[near], part);
    const area = boxArea(pixels);
    if (
      pixels.length / area < BADGE_SOLIDITY ||
      area < logoArea * BADGE_SHARE
    ) {
      continue;
    }
    for (const at of pixels) isBadge[at] = 1;
  }
  let closedIn = 0;
  for (let index = 0; index < width * height; index += 1) {
    if (
      !outside[index] &&
      !isBadge[index] &&
      distance(data, index * 4, ground) <= GROUND_SPREAD
    ) {
      closedIn += 1;
    }
  }
  if (closedIn > width * height * CLOSED_IN_WHITE) return undefined;
  return { data: out, height, width };
}

/** Share of the painted pixels, each counted by its opacity, seen on the dark plate. */
function seenOnDark({ data }: Pixels) {
  let painted = 0;
  let seen = 0;
  for (let at = 0; at < data.length; at += 4) {
    const opacity = (data[at + 3] ?? 0) / 255;
    if (opacity === 0) continue;
    painted += opacity;
    if (isSeenOnDark(data, at)) seen += opacity;
  }
  return painted === 0 ? 0 : seen / painted;
}

/** Whether the pixel at `at`, drawn over the dark plate, stands out from it. */
function isSeenOnDark(data: Uint8ClampedArray, at: number) {
  const under = luminance(
    DARK_PLATE[0] ?? 0,
    DARK_PLATE[1] ?? 0,
    DARK_PLATE[2] ?? 0,
  );
  const opacity = (data[at + 3] ?? 0) / 255;
  const shown = [0, 1, 2].map((channel) =>
    Math.round(
      (data[at + channel] ?? 0) * opacity +
        (DARK_PLATE[channel] ?? 0) * (1 - opacity),
    ),
  );
  const over = luminance(shown[0] ?? 0, shown[1] ?? 0, shown[2] ?? 0);
  return (
    (Math.max(over, under) + 0.05) / (Math.min(over, under) + 0.05) >=
    SEEN_ON_DARK
  );
}

/**
 * Share of the logo's outline, its mostly opaque pixels beside a mostly clear
 * one, that does not stand out from the dark plate: a dark word or a dark
 * line around the logo, lost against it.
 */
function unseenOutline({ data, height, width }: Pixels) {
  const isInk = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < width &&
    y < height &&
    (data[(y * width + x) * 4 + 3] ?? 0) >= 128;
  let outline = 0;
  let unseen = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!isInk(x, y)) continue;
      if (
        isInk(x - 1, y) &&
        isInk(x + 1, y) &&
        isInk(x, y - 1) &&
        isInk(x, y + 1)
      ) {
        continue;
      }
      outline += 1;
      if (!isSeenOnDark(data, (y * width + x) * 4)) unseen += 1;
    }
  }
  return outline === 0 ? 0 : unseen / outline;
}

/**
 * An icon drawn on a white tile (App Store art, a favicon on a white square)
 * as its logo alone, to sit on a dark plate. Undefined for an icon whose
 * ground is clear or a color (the brand's own tile), whose logo fills the
 * tile or barely shows, that closes in white of its own, or whose logo would
 * not be seen on the dark plate, in the whole or along its outline. A tile with a margin around it (a Mac
 * app's squircle) is drawn as it is.
 */
export function whiteTileCutout(pixels: Pixels): Pixels | undefined {
  const box = boxOf(pixels);
  if (
    box.right - box.left + 1 < pixels.width * FULL_BLEED ||
    box.bottom - box.top + 1 < pixels.height * FULL_BLEED
  ) {
    return undefined;
  }
  const ground = whiteGroundOf(pixels);
  if (!ground) return undefined;
  const logo = cleared(pixels, ground);
  if (!logo) return undefined;
  const area = (box.right - box.left + 1) * (box.bottom - box.top + 1);
  let painted = 0;
  for (let at = 3; at < logo.data.length; at += 4) {
    painted += (logo.data[at] ?? 0) / 255;
  }
  const cover = painted / area;
  if (cover > 0.75 || cover < 0.05) return undefined;
  return seenOnDark(logo) >= SEEN_SHARE && unseenOutline(logo) < UNSEEN_OUTLINE
    ? logo
    : undefined;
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
