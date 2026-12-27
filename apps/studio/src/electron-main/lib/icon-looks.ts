import {
  directoryIconUrl,
  DIRECTORY_ICON_HOST,
} from "@instrument-org/shared/app-icon";
import { INK_SAMPLE_SIDE, inkOf } from "@/shared/icon-fit";
import {
  type IconLook,
  IconLookSchema,
  type IconLooksSchema,
  SHIPPED_LOOKS_FILE,
  ShippedIconLooksSchema,
} from "@/shared/icon-look";
import {
  CUT_SIDE,
  type Pixels,
  whiteTileCutout,
} from "@/shared/white-tile-cutout";
import { app, nativeImage, type NativeImage } from "electron";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { z } from "zod";

import {
  FILE_OPEN_ICON_HOST,
  readFileOpenIcon,
  SITE_ICON_HOST,
  siteIconDeps,
  storePng,
} from "./app-protocol";
import { drawnFrom } from "./app-icons";
import { directoryCutoutUrl, getDirectoryIconsDir } from "./directory-icons";
import { createScopedLogger } from "./electron-logger";
import { recordedPageIcon } from "./page-icons";
import { siteIconFor, siteMarkFor } from "./site-icons";

const log = createScopedLogger("IconLooks");

type IconLooks = z.output<typeof IconLooksSchema>;

/**
 * How each app icon is drawn on its plate (`IconLook`), so the window never
 * reads an icon's pixels. The directory's own icons were measured when they
 * were refreshed (`scripts/measure-directory-icons.ts`); every other icon a
 * window draws on a plate (a Mac app's, an app's own, a site's) is measured
 * here the first time a window asks, from the bytes this process serves it
 * from, and kept on this computer by its address with its bytes' digest, so
 * the next launch hands it over before any icon is drawn and a site's icon
 * that changed is measured again. Each such look carries that digest, which
 * tells a row of site icons which sites have the same icon.
 *
 * PNG and JPEG are read here, which is nearly every site's icon and every Mac
 * app's. An SVG is drawn first in a window nobody sees (`drawSvgOnClear`), in
 * each scheme, as an app's own icon often is one. An ICO, or an SVG that does
 * not draw, has no ink (`ink: null`), drawn as it is.
 */

const KEPT_FILE = "icon-looks.json";
const KEPT_VERSION = 3;

const KeptSchema = z.object({
  looks: z.record(
    z.string(),
    z.object({ digest: z.string(), look: IconLookSchema }),
  ),
  /** Raised when what a look measures changes, so a kept one is measured again. */
  version: z.literal(KEPT_VERSION),
});
type Kept = z.output<typeof KeptSchema>["looks"];

let shipped: Promise<IconLooks> | undefined;
let kept: Promise<Kept> | undefined;
const measuring = new Map<string, Promise<IconLook | undefined>>();
let saveTimer: NodeJS.Timeout | undefined;

/** The directory's icons' looks, by the address each is drawn from. */
function shippedLooks(): Promise<IconLooks> {
  shipped ??= (async () => {
    const looks: IconLooks = {};
    try {
      const read = ShippedIconLooksSchema.parse(
        JSON.parse(
          await fs.readFile(
            path.join(getDirectoryIconsDir(), SHIPPED_LOOKS_FILE),
            "utf8",
          ),
        ),
      );
      for (const [file, { cutoutInk, darkInk, ink }] of Object.entries(read)) {
        const slug = file.replace(/\.(?:svg|webp)$/, "");
        looks[directoryIconUrl(file)] = {
          ink,
          ...(darkInk !== undefined && { darkInk }),
          ...(cutoutInk && {
            cutout: { ink: cutoutInk, url: directoryCutoutUrl(slug) },
          }),
        };
      }
    } catch (error) {
      // A build without the file draws the directory's icons as they are.
      log.warn("Couldn't read the directory's icon looks", { error });
    }
    return looks;
  })();
  return shipped;
}

function keptPath() {
  return path.join(app.getPath("userData"), KEPT_FILE);
}

function keptLooks(): Promise<Kept> {
  kept ??= fs
    .readFile(keptPath(), "utf8")
    .then((text) => KeptSchema.parse(JSON.parse(text)).looks)
    .catch(() => ({}));
  return kept;
}

/** Writes the kept looks a moment after the last change, whole. */
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void (async () => {
      const looks = await keptLooks();
      const temporary = `${keptPath()}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(
          temporary,
          JSON.stringify({ looks, version: KEPT_VERSION } satisfies z.input<
            typeof KeptSchema
          >),
        );
        await fs.rename(temporary, keptPath());
      } catch (error) {
        log.warn("Couldn't keep icon looks", { error });
        await fs.rm(temporary, { force: true });
      }
    })();
  }, 1000);
}

/** Every look known before any icon is drawn: the directory's and those kept here. */
export async function allIconLooks(): Promise<IconLooks> {
  const looks = { ...(await shippedLooks()) };
  for (const [key, { digest, look }] of Object.entries(await keptLooks())) {
    looks[key] = { ...look, digest };
  }
  return looks;
}

/**
 * The looks of the icons at `keys`, measured where they are not kept or
 * their bytes have changed. An address this process does not serve an icon
 * at, or one with no icon there now, is left out.
 */
export async function measureIconLooks(keys: string[]): Promise<IconLooks> {
  const looks: IconLooks = {};
  for (const key of new Set(keys)) {
    let pending = measuring.get(key);
    if (!pending) {
      pending = lookAt(key).finally(() => measuring.delete(key));
      measuring.set(key, pending);
    }
    const look = await pending;
    if (look) {
      looks[key] = look;
    }
  }
  return looks;
}

async function lookAt(key: string): Promise<IconLook | undefined> {
  // An app's icon named by an address that says nothing of its bytes, else
  // the address the icon is served at itself.
  const url = URL.parse((await drawnFrom(key)) ?? key);
  if (!url) {
    return undefined;
  }
  if (url.hostname === DIRECTORY_ICON_HOST) {
    return (await shippedLooks())[url.href];
  }
  const icon = await iconBytes(url);
  if (!icon) {
    return undefined;
  }
  const digest = createHash("sha256").update(icon.bytes).digest("hex");
  const looks = await keptLooks();
  const known = looks[key];
  if (known?.digest === digest) {
    return { ...known.look, digest };
  }
  // Measuring a large icon's cutout takes a few milliseconds of this
  // thread; one at a time, each in a turn of its own.
  await nextTurn();
  const look = await lookOfIcon(icon);
  looks[key] = { digest, look };
  saveSoon();
  return { ...look, digest };
}

/** The bytes this process serves an icon address with. */
async function iconBytes(
  url: URL,
): Promise<undefined | { bytes: Buffer; type: string }> {
  switch (url.hostname) {
    case FILE_OPEN_ICON_HOST: {
      const file = url.pathname.slice(1);
      const bytes = await readFileOpenIcon(file);
      return bytes && { bytes, type: file.endsWith(".svg") ? "svg" : "png" };
    }
    case SITE_ICON_HOST: {
      const host = decodeURIComponent(url.pathname.slice(1)).toLowerCase();
      const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
      const pageUrl = url.searchParams.get("page");
      const icon = await (
        url.searchParams.get("variant") === "mark"
          ? siteMarkFor(host, theme, siteIconDeps())
          : (async () =>
              (pageUrl
                ? await recordedPageIcon({ host, pageUrl }, siteIconDeps())
                : undefined) ?? siteIconFor(host, theme, siteIconDeps()))()
      ).catch(() => undefined);
      return icon && { bytes: icon.bytes, type: icon.type };
    }
    default: {
      return undefined;
    }
  }
}

/** An icon's look from its bytes, kept nowhere. `type` is its media type or its extension. */
export async function lookOfIcon({
  bytes,
  type,
}: {
  bytes: Buffer;
  type: string;
}): Promise<IconLook> {
  if (/svg/.test(type)) {
    return measureSvg(bytes);
  }
  return /png|jpe?g/.test(type)
    ? measureImage(nativeImage.createFromBuffer(bytes))
    : { ink: null };
}

/** An SVG's look, with its dark half's ink where it draws another in the dark scheme. */
async function measureSvg(bytes: Buffer): Promise<IconLook> {
  try {
    // Loaded with the first SVG, not with the app.
    const { drawSvgOnClear } = await import("./rendered-pictures");
    const light = await drawSvgOnClear(bytes, CUT_SIDE, "light");
    const dark = await drawSvgOnClear(bytes, CUT_SIDE, "dark");
    const look = await measureImage(light);
    return light.toBitmap().equals(dark.toBitmap()) || dark.isEmpty()
      ? look
      : {
          ...look,
          darkInk: inkOf(contained(dark, INK_SAMPLE_SIDE)) ?? null,
        };
  } catch {
    // Logged where it is drawn.
    return { ink: null };
  }
}

async function measureImage(image: NativeImage): Promise<IconLook> {
  if (image.isEmpty()) {
    return { ink: null };
  }
  const ink = inkOf(contained(image, INK_SAMPLE_SIDE)) ?? null;
  const { height, width } = image.getSize();
  const longest = Math.max(width, height);
  const cut = whiteTileCutout(
    pixelsOf(
      longest > CUT_SIDE
        ? image.resize({
            height: Math.round((height * CUT_SIDE) / longest),
            quality: "best",
            width: Math.round((width * CUT_SIDE) / longest),
          })
        : image,
    ),
  );
  if (!cut) {
    return { ink };
  }
  const logo = imageOf(cut);
  const cutoutInk = inkOf(contained(logo, INK_SAMPLE_SIDE));
  const url = cutoutInk && (await storePng(logo.toPNG()));
  return cutoutInk && url ? { cutout: { ink: cutoutInk, url }, ink } : { ink };
}

/**
 * An image's pixels as straight-alpha RGBA, as a canvas gives them, from
 * nativeImage's premultiplied BGRA.
 */
function pixelsOf(image: NativeImage): Pixels {
  const { height, width } = image.getSize();
  const bgra = image.toBitmap();
  const data = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    const alpha = bgra[at + 3] ?? 0;
    const unpremultiply = alpha === 0 ? 0 : 255 / alpha;
    data[at] = (bgra[at + 2] ?? 0) * unpremultiply;
    data[at + 1] = (bgra[at + 1] ?? 0) * unpremultiply;
    data[at + 2] = (bgra[at] ?? 0) * unpremultiply;
    data[at + 3] = alpha;
  }
  return { data, height, width };
}

/** Straight-alpha RGBA pixels as an image, the way back from `pixelsOf`. */
function imageOf({ data, height, width }: Pixels): NativeImage {
  const bgra = Buffer.alloc(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3] ?? 0;
    const premultiply = alpha / 255;
    bgra[at] = Math.round((data[at + 2] ?? 0) * premultiply);
    bgra[at + 1] = Math.round((data[at + 1] ?? 0) * premultiply);
    bgra[at + 2] = Math.round((data[at] ?? 0) * premultiply);
    bgra[at + 3] = alpha;
  }
  return nativeImage.createFromBitmap(bgra, { height, width });
}

/** An image drawn into a `side` square as `object-fit: contain` draws it. */
function contained(image: NativeImage, side: number): Pixels {
  const { height, width } = image.getSize();
  const fit = side / Math.max(width, height);
  const drawnWidth = Math.max(1, Math.round(width * fit));
  const drawnHeight = Math.max(1, Math.round(height * fit));
  const drawn = pixelsOf(
    image.resize({ height: drawnHeight, quality: "best", width: drawnWidth }),
  );
  const data = new Uint8ClampedArray(side * side * 4);
  const left = Math.floor((side - drawnWidth) / 2);
  const top = Math.floor((side - drawnHeight) / 2);
  for (let row = 0; row < drawnHeight; row += 1) {
    data.set(
      drawn.data.subarray(row * drawnWidth * 4, (row + 1) * drawnWidth * 4),
      ((top + row) * side + left) * 4,
    );
  }
  return { data, height: side, width: side };
}
