import { z } from "zod";

const IconInkSchema = z.object({
  height: z.number(),
  light: z.number(),
  solidity: z.number(),
  width: z.number(),
  x: z.number(),
  y: z.number(),
});

/**
 * How an app icon is drawn on its plate, measured once by the main process
 * from the icon's pixels (or, for the icons the directory ships, when they
 * are refreshed) and handed to the window with the icon, so the window draws
 * it fitted on its first frame and reads no pixels itself.
 */
export const IconLookSchema = z.object({
  /** The icon's ink as drawn in a light scheme; null where its pixels could not be read, which draws it as it is. */
  ink: IconInkSchema.nullable(),
  /** An SVG's ink in a dark scheme, where it carries a half for each. */
  darkInk: IconInkSchema.nullable().optional(),
  /** The logo of an icon drawn on a white tile, cut from the tile for a dark plate (`whiteTileCutout`). */
  cutout: z.object({ ink: IconInkSchema, url: z.string() }).optional(),
  /**
   * The SHA-256 of the bytes the main process serves the icon with, for an
   * icon it reads: sites whose icons have the same one are drawn once in a
   * row of icons (`same-icon-sites.ts`).
   */
  digest: z.string().optional(),
});

export type IconLook = z.output<typeof IconLookSchema>;

/** Each icon's look by its address (`iconLookKey`). */
export const IconLooksSchema = z.record(z.string(), IconLookSchema);

/** The file beside the directory's icons that has each one's look. */
export const SHIPPED_LOOKS_FILE = "looks.json";
/** The folder beside the directory's icons that has each cutout, as `<slug>.webp`. */
export const SHIPPED_CUTOUTS_DIR = "dark";

/**
 * The looks of the icons the directory ships, by file name, written by
 * `scripts/measure-directory-icons.ts` whenever the icons change. `digest`
 * is the icon's bytes' SHA-256, which is how a test tells a look from an
 * icon that has changed since.
 */
export const ShippedIconLooksSchema = z.record(
  z.string(),
  z.object({
    cutoutInk: IconInkSchema.optional(),
    darkInk: IconInkSchema.nullable().optional(),
    digest: z.string(),
    ink: IconInkSchema.nullable(),
  }),
);

/**
 * The address an icon's look is kept under: the address it is drawn from,
 * less the count the window adds to ask again for a site's icon that failed
 * to load (`getFaviconUrl`), which names the same icon.
 */
export function iconLookKey(src: string): string {
  if (!src.includes("retry=")) {
    return src;
  }
  try {
    const url = new URL(src);
    url.searchParams.delete("retry");
    return url.href;
  } catch {
    return src;
  }
}
