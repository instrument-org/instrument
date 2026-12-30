import { type Bitmap } from "./png.ts";

/**
 * One pixel's red, green and blue in a profile's color space as sRGB's, each
 * 0 to 255, packed as `0xRRGGBB`.
 */
export type SrgbConversion = (
  red: number,
  green: number,
  blue: number,
) => number;

/**
 * sRGB's primaries as an ICC profile keeps them, adapted to the D50 white
 * every profile's colors are measured against: each column is red, green or
 * blue at full strength. skcms's and the ICC's own sRGB profile's values.
 */
const SRGB_TO_XYZ_D50 = [
  [0.436_065_674, 0.385_147_095, 0.143_066_406],
  [0.222_488_403, 0.716_873_169, 0.060_607_91],
  [0.013_916_016, 0.097_076_416, 0.714_096_069],
];

/** How finely a light level is looked up on its way back to sRGB's curve. */
const LEVELS = 65_535;

/** One of an ICC profile's tags, by its signature: its type's signature and its bytes. */
function tagOf(profile: Buffer, signature: string) {
  const count = profile.readUInt32BE(128);
  for (let index = 0; index < count; index += 1) {
    const at = 132 + index * 12;
    if (at + 12 > profile.length) {
      return undefined;
    }
    if (profile.toString("latin1", at, at + 4) === signature) {
      const offset = profile.readUInt32BE(at + 4);
      const size = profile.readUInt32BE(at + 8);
      if (offset + size > profile.length || size < 8) {
        return undefined;
      }
      const body = profile.subarray(offset, offset + size);
      return { body, type: body.toString("latin1", 0, 4) };
    }
  }
  return undefined;
}

const fixed = (bytes: Buffer, at: number) => bytes.readInt32BE(at) / 65_536;

/** A primary's color in the profile's D50-adapted XYZ (`rXYZ`, `gXYZ`, `bXYZ`). */
function primaryOf(profile: Buffer, signature: string) {
  const tag = tagOf(profile, signature);
  if (tag?.type !== "XYZ " || tag.body.length < 20) {
    return undefined;
  }
  return [fixed(tag.body, 8), fixed(tag.body, 12), fixed(tag.body, 16)];
}

/**
 * A channel's curve (`rTRC`, `gTRC`, `bTRC`) as the light level of each of
 * its 256 values, 0 to 1: a `curv` of a gamma or a table, or a `para`.
 */
function curveOf(profile: Buffer, signature: string) {
  const tag = tagOf(profile, signature);
  if (!tag) {
    return undefined;
  }
  const { body } = tag;
  let curve: ((value: number) => number) | undefined;
  if (tag.type === "curv" && body.length >= 12) {
    const count = body.readUInt32BE(8);
    if (body.length < 12 + count * 2) {
      return undefined;
    }
    if (count === 0) {
      curve = (value) => value;
    } else if (count === 1) {
      const gamma = body.readUInt16BE(12) / 256;
      curve = (value) => value ** gamma;
    } else {
      curve = (value) => {
        const place = value * (count - 1);
        const below = Math.floor(place);
        const above = Math.min(count - 1, below + 1);
        const low = body.readUInt16BE(12 + below * 2);
        const high = body.readUInt16BE(12 + above * 2);
        return (low + (high - low) * (place - below)) / 65_535;
      };
    }
  } else if (tag.type === "para" && body.length >= 16) {
    const kind = body.readUInt16BE(8);
    const counts = [1, 3, 4, 5, 7];
    const wanted = counts[kind];
    if (wanted !== undefined && body.length >= 12 + wanted * 4) {
      const [g = 1, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from(
        { length: wanted },
        (_parameter, index) => fixed(body, 12 + index * 4),
      );
      const power = (value: number) => Math.max(0, a * value + b) ** g;
      curve = [
        (value: number) => value ** g,
        (value: number) => (value >= -b / a ? power(value) : 0),
        (value: number) => (value >= -b / a ? power(value) + c : c),
        (value: number) => (value >= d ? power(value) : c * value),
        (value: number) => (value >= d ? power(value) + e : c * value + f),
      ][kind];
    }
  }
  if (!curve) {
    return undefined;
  }
  const levels = new Float64Array(256);
  for (let value = 0; value < 256; value += 1) {
    levels[value] = Math.min(1, Math.max(0, curve(value / 255)));
  }
  return levels;
}

function inverted(m: number[][]): number[][] | undefined {
  const [
    [a = 0, b = 0, c = 0] = [],
    [d = 0, e = 0, f = 0] = [],
    [g = 0, h = 0, i = 0] = [],
  ] = m;
  const determinant =
    a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(determinant) < 1e-9) {
    return undefined;
  }
  return [
    [
      (e * i - f * h) / determinant,
      (c * h - b * i) / determinant,
      (b * f - c * e) / determinant,
    ],
    [
      (f * g - d * i) / determinant,
      (a * i - c * g) / determinant,
      (c * d - a * f) / determinant,
    ],
    [
      (d * h - e * g) / determinant,
      (b * g - a * h) / determinant,
      (a * e - b * d) / determinant,
    ],
  ];
}

const times = (m: number[][], n: number[][]) =>
  m.map((row) =>
    [0, 1, 2].map((column) =>
      row.reduce((sum, value, at) => sum + value * (n[at]?.[column] ?? 0), 0),
    ),
  );

/**
 * The conversion from an RGB ICC profile's color space to sRGB, for a
 * profile of primaries and curves (matrix/TRC), which is every profile
 * Chromium tags a capture with on a display that is not HDR. Colors sRGB has
 * no room for are clipped to its edge, as Chromium's own conversion does.
 * Undefined for any other profile, and for bytes that are not one.
 */
export function srgbConversionOf(
  iccProfile: Uint8Array,
): SrgbConversion | undefined {
  const profile = Buffer.from(
    iccProfile.buffer,
    iccProfile.byteOffset,
    iccProfile.byteLength,
  );
  if (
    profile.length < 132 ||
    profile.toString("latin1", 16, 20) !== "RGB " ||
    profile.toString("latin1", 20, 24) !== "XYZ "
  ) {
    return undefined;
  }
  const primaries = ["rXYZ", "gXYZ", "bXYZ"].map((tag) =>
    primaryOf(profile, tag),
  );
  const curves = ["rTRC", "gTRC", "bTRC"].map((tag) => curveOf(profile, tag));
  const [red, green, blue] = primaries;
  const [redLevels, greenLevels, blueLevels] = curves;
  const toSrgb = inverted(SRGB_TO_XYZ_D50);
  if (
    !red ||
    !green ||
    !blue ||
    !redLevels ||
    !greenLevels ||
    !blueLevels ||
    !toSrgb
  ) {
    return undefined;
  }
  const toXyz = [0, 1, 2].map((row) => [
    red[row] ?? 0,
    green[row] ?? 0,
    blue[row] ?? 0,
  ]);
  const m = times(toSrgb, toXyz).flat();
  const [
    m0 = 0,
    m1 = 0,
    m2 = 0,
    m3 = 0,
    m4 = 0,
    m5 = 0,
    m6 = 0,
    m7 = 0,
    m8 = 0,
  ] = m;
  // sRGB's curve, from a light level in steps of 1/LEVELS to the value.
  const encoded = new Uint8Array(LEVELS + 1);
  for (let level = 0; level <= LEVELS; level += 1) {
    const linear = level / LEVELS;
    encoded[level] = Math.round(
      255 *
        (linear <= 0.003_130_8
          ? 12.92 * linear
          : 1.055 * linear ** (1 / 2.4) - 0.055),
    );
  }
  const back = (linear: number) =>
    encoded[Math.round(Math.min(1, Math.max(0, linear)) * LEVELS)] ?? 0;
  return (r, g, b) => {
    const lr = redLevels[r] ?? 0;
    const lg = greenLevels[g] ?? 0;
    const lb = blueLevels[b] ?? 0;
    return (
      (back(m0 * lr + m1 * lg + m2 * lb) << 16) |
      (back(m3 * lr + m4 * lg + m5 * lb) << 8) |
      back(m6 * lr + m7 * lg + m8 * lb)
    );
  };
}

/**
 * A PNG row's pixels, red, green and blue and alpha where `channels` is 4,
 * as sRGB's, in place. Alpha is not premultiplied in a PNG, so it stays.
 */
export function rowToSrgb(
  line: Uint8Array,
  channels: 3 | 4,
  convert: SrgbConversion,
): void {
  // A page is mostly runs of one color: each is converted once.
  let last = -1;
  let lastSrgb = 0;
  for (let at = 0; at + 2 < line.length; at += channels) {
    const color =
      ((line[at] ?? 0) << 16) |
      ((line[at + 1] ?? 0) << 8) |
      (line[at + 2] ?? 0);
    if (color !== last) {
      last = color;
      lastSrgb = convert(color >>> 16, (color >>> 8) & 0xff, color & 0xff);
    }
    line[at] = lastSrgb >>> 16;
    line[at + 1] = (lastSrgb >>> 8) & 0xff;
    line[at + 2] = lastSrgb & 0xff;
  }
}

/**
 * A bitmap's pixels as sRGB's, in place: blue, green, red and alpha, colors
 * premultiplied by alpha (`Bitmap`).
 */
export function bitmapToSrgb(bitmap: Bitmap, convert: SrgbConversion): void {
  const { data } = bitmap;
  let last = -1;
  let lastSrgb = 0;
  for (let at = 0; at + 3 < data.length; at += 4) {
    const alpha = data[at + 3] ?? 0xff;
    if (alpha === 0) {
      continue;
    }
    const color =
      ((data[at + 2] ?? 0) << 16) |
      ((data[at + 1] ?? 0) << 8) |
      (data[at] ?? 0);
    if (color !== last || alpha !== 0xff) {
      last = alpha === 0xff ? color : -1;
      const own = (premultiplied: number) =>
        alpha === 0xff
          ? premultiplied
          : Math.min(0xff, Math.round((premultiplied * 0xff) / alpha));
      lastSrgb = convert(
        own(color >>> 16),
        own((color >>> 8) & 0xff),
        own(color & 0xff),
      );
    }
    const again = (value: number) =>
      alpha === 0xff ? value : Math.round((value * alpha) / 0xff);
    data[at] = again(lastSrgb & 0xff);
    data[at + 1] = again((lastSrgb >>> 8) & 0xff);
    data[at + 2] = again(lastSrgb >>> 16);
  }
}
