/** The legacy palette an indexed color names. */
const INDEXED = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
];

/** The theme's colors by name, in the order a cell's `theme` index counts them. */
export const THEME_COLOR_NAMES = [
  "lt1",
  "dk1",
  "lt2",
  "dk2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;

/**
 * A spreadsheet color element as `#rrggbb`, or undefined for none or
 * automatic. `theme` is the workbook's theme colors as `rrggbb`, in the order
 * of {@link THEME_COLOR_NAMES}.
 */
export function spreadsheetColor(
  attribute: (name: string) => string | undefined,
  theme: readonly string[],
): string | undefined {
  const rgb = attribute("rgb");
  const index = attribute("indexed");
  const themed = attribute("theme");
  let hex: string | undefined;
  if (rgb !== undefined && /^[0-9a-f]{6,8}$/i.test(rgb)) {
    hex = rgb.slice(-6);
  } else if (themed !== undefined) {
    hex = theme[Number(themed)];
  } else if (index !== undefined) {
    hex = INDEXED[Number(index)];
  }
  if (hex === undefined) {
    return;
  }
  const tint = Number(attribute("tint") ?? 0);
  return `#${(tint ? tinted(hex, tint) : hex).toLowerCase()}`;
}

/** A color lightened or darkened by a tint, as Excel applies one to its luminance. */
function tinted(hex: string, tint: number) {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map(
    (at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255,
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  const saturation =
    delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  let sector = 0;
  if (delta !== 0) {
    sector =
      max === r
        ? (g - b) / delta
        : max === g
          ? (b - r) / delta + 2
          : (r - g) / delta + 4;
  }
  const hue = (((sector * 60) % 360) + 360) % 360;
  const tintedLightness =
    tint < 0 ? lightness * (1 + tint) : lightness * (1 - tint) + tint;
  const reach = saturation * Math.min(tintedLightness, 1 - tintedLightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return tintedLightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [0, 8, 4]
    .map((n) =>
      Math.round(Math.min(1, Math.max(0, channel(n))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
}
