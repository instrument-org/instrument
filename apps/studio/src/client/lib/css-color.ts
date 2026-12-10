/** A color in sRGB: channels 0 to 255, unrounded, and alpha 0 to 1. */
export interface Rgba {
  alpha: number;
  b: number;
  g: number;
  r: number;
}

// The notations a code span is read as a color in. A CSS name (`red`) is left
// out on purpose: in a reply it is as often a word or a variable as a color.
const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const FUNCTION =
  /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[^()]+\s*\)$/i;

/**
 * Whether text is written as a CSS color in one of the notations a reply's
 * code span shows a swatch for. The notation only: whether the browser reads
 * it is `readColor`'s question.
 */
export const isColorNotation = (text: string) => {
  const value = text.trim();
  return HEX.test(value) || FUNCTION.test(value);
};

const LEGACY_RGB =
  /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i;

/**
 * The color a canvas reports its fill style as, when it reports one in sRGB:
 * `#rrggbb` for an opaque color and `rgba(r, g, b, a)` for one with alpha.
 * Undefined for the notations it hands back as written (`oklch(…)`).
 */
export function rgbaOfSerialized(text: string): Rgba | undefined {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(text);
  if (hex) {
    const [r, g, b] = hex.slice(1).map((pair) => Number.parseInt(pair, 16));
    return { alpha: 1, b: b ?? 0, g: g ?? 0, r: r ?? 0 };
  }
  const rgb = LEGACY_RGB.exec(text);
  if (!rgb) {
    return undefined;
  }
  return {
    alpha: rgb[4] === undefined ? 1 : Number(rgb[4]),
    b: Number(rgb[3]),
    g: Number(rgb[2]),
    r: Number(rgb[1]),
  };
}

const clampByte = (value: number) => Math.min(255, Math.max(0, value));
const byte = (value: number) => Math.round(clampByte(value));
const trimmed = (value: number, digits: number) =>
  String(Number(value.toFixed(digits)));
const alphaPart = ({ alpha }: Rgba) =>
  alpha < 1 ? ` / ${trimmed(alpha, 2)}` : "";

export const hexOf = (color: Rgba) => {
  const pairs = [color.r, color.g, color.b].map((channel) =>
    byte(channel).toString(16).padStart(2, "0"),
  );
  if (color.alpha < 1) {
    pairs.push(
      Math.round(color.alpha * 255)
        .toString(16)
        .padStart(2, "0"),
    );
  }
  return `#${pairs.join("").toUpperCase()}`;
};

export const rgbOf = (color: Rgba) =>
  `rgb(${byte(color.r)} ${byte(color.g)} ${byte(color.b)}${alphaPart(color)})`;

export function hslOf(color: Rgba) {
  const r = clampByte(color.r) / 255;
  const g = clampByte(color.g) / 255;
  const b = clampByte(color.b) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  let hue = 0;
  if (chroma !== 0) {
    if (max === r) {
      hue = ((g - b) / chroma) % 6;
    } else if (max === g) {
      hue = (b - r) / chroma + 2;
    } else {
      hue = (r - g) / chroma + 4;
    }
  }
  const saturation =
    chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * lightness - 1));
  return `hsl(${Math.round((hue * 60 + 360) % 360)} ${Math.round(saturation * 100)}% ${Math.round(lightness * 100)}%${alphaPart(color)})`;
}

const linear = (channel: number) => {
  const value = clampByte(channel) / 255;
  return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** OKLCH, by Björn Ottosson's matrices from linear sRGB. */
export function oklchOf(color: Rgba) {
  const r = linear(color.r);
  const g = linear(color.g);
  const b = linear(color.b);
  const l = Math.cbrt(
    0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b,
  );
  const m = Math.cbrt(
    0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b,
  );
  const s = Math.cbrt(
    0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b,
  );
  const lightness =
    0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s;
  const a = 1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s;
  const bAxis = 0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s;
  const chroma = Math.hypot(a, bAxis);
  // A gray has no hue, and rounding leaves it a tiny chroma pointing anywhere.
  const hue =
    chroma < 0.000_5 ? 0 : ((Math.atan2(bAxis, a) * 180) / Math.PI + 360) % 360;
  return `oklch(${trimmed(lightness, 3)} ${trimmed(chroma < 0.000_5 ? 0 : chroma, 3)} ${trimmed(hue, 1)}${alphaPart(color)})`;
}

const over = (top: Rgba, under: Rgba): Rgba => ({
  alpha: 1,
  b: top.b * top.alpha + under.b * (1 - top.alpha),
  g: top.g * top.alpha + under.g * (1 - top.alpha),
  r: top.r * top.alpha + under.r * (1 - top.alpha),
});

const WHITE: Rgba = { alpha: 1, b: 255, g: 255, r: 255 };

const luminance = (color: Rgba) =>
  0.2126 * linear(color.r) +
  0.7152 * linear(color.g) +
  0.0722 * linear(color.b);

/**
 * The WCAG 2 contrast ratio of a text color on a background, from 1 to 21. A
 * see-through background is taken over white, and see-through text over that
 * background, as a page would draw them.
 */
export function contrastRatio(text: Rgba, background: Rgba) {
  const ground = over(background, WHITE);
  const one = luminance(over(text, ground));
  const two = luminance(ground);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

/** What WCAG 2 passes a ratio for: all text, large text only, or none. */
export type ContrastGrade = "AA" | "AA Large" | "AAA" | "Fails";

export const contrastGrade = (ratio: number): ContrastGrade => {
  if (ratio >= 7) {
    return "AAA";
  }
  if (ratio >= 4.5) {
    return "AA";
  }
  return ratio >= 3 ? "AA Large" : "Fails";
};

/**
 * A ratio as contrast checkers write it, to two decimals (`5.17:1`, `21:1`),
 * floored so a pair is never shown passing a threshold it misses by a
 * rounding.
 */
export const ratioText = (ratio: number) =>
  `${trimmed(Math.floor(ratio * 100) / 100, 2)}:1`;
