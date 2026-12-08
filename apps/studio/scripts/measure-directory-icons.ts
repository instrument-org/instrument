/**
 * Measures every icon the directory ships for how the app draws it on a
 * plate, and writes what it found beside the icons: `looks.json` (each
 * icon's ink, in each scheme an SVG draws differently in, with its bytes'
 * digest) and `dark/<slug>.png`, the logo of an icon drawn on a white tile
 * cut from the tile for a dark plate. The app reads both as they are, so it
 * never reads an icon's pixels to draw it.
 *
 * Run it after `script:refresh-directory-icons` changes an icon; a test
 * fails on an icon whose look is missing or older than the icon.
 *
 * The icons are drawn by Chromium, headless through Playwright, as the
 * window would draw them; the measuring is the app's own (`icon-fit.ts`,
 * `white-tile-cutout.ts`).
 *
 * Usage:
 *   pnpm --filter @instrument-org/studio directory-icons:measure
 */

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { chromium, type Page } from "playwright";

import {
  INK_SAMPLE_SIDE,
  type IconInk,
  inkOf,
} from "../src/shared/icon-fit.ts";
import {
  SHIPPED_CUTOUTS_DIR,
  SHIPPED_LOOKS_FILE,
  type ShippedIconLooksSchema,
} from "../src/shared/icon-look.ts";
import {
  CUT_SIDE,
  type Pixels,
  whiteTileCutout,
} from "../src/shared/white-tile-cutout.ts";

type ShippedLooks = import("zod").output<typeof ShippedIconLooksSchema>;

const ICONS_DIR = path.resolve(
  import.meta.dirname,
  "../../../packages/workspace/directory-icons",
);
const CUTOUTS_DIR = path.join(ICONS_DIR, SHIPPED_CUTOUTS_DIR);
const ICON_FILE = /^([a-z0-9][a-z0-9-]*)\.(png|svg)$/;

type Drawn = { data: string; height: number; width: number };

/**
 * Draws an image into a canvas in the page and returns its pixels: into a
 * `side` square as `object-fit: contain` draws it, or at its own shape with
 * its longest side at most `side` (`square` false).
 */
async function draw(
  page: Page,
  src: string,
  {
    scheme,
    side,
    square,
  }: { scheme: "dark" | "light"; side: number; square: boolean },
): Promise<Pixels> {
  // An SVG image follows the scheme its page prefers.
  await page.emulateMedia({ colorScheme: scheme });
  const drawn: Drawn = await page.evaluate(
    // Runs in the page, so it takes what it draws as one argument.
    async (asked) => {
      const { side: box } = asked;
      const image = new Image();
      image.style.colorScheme = asked.scheme;
      document.body.append(image);
      image.src = asked.src;
      await image.decode();
      // An SVG with only a viewBox has no natural size; it fills the square.
      const naturalWidth = image.naturalWidth || box;
      const naturalHeight = image.naturalHeight || box;
      const fit = Math.min(1, box / Math.max(naturalWidth, naturalHeight));
      const fitSquare = box / Math.max(naturalWidth, naturalHeight);
      const width = asked.square ? box : Math.round(naturalWidth * fit);
      const height = asked.square ? box : Math.round(naturalHeight * fit);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d context");
      if (asked.square) {
        const drawnWidth = naturalWidth * fitSquare;
        const drawnHeight = naturalHeight * fitSquare;
        context.drawImage(
          image,
          (box - drawnWidth) / 2,
          (box - drawnHeight) / 2,
          drawnWidth,
          drawnHeight,
        );
      } else {
        context.drawImage(image, 0, 0, width, height);
      }
      image.remove();
      const bytes = context.getImageData(0, 0, width, height).data;
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { data: btoa(binary), height, width };
    },
    { scheme, side, square, src },
  );
  return {
    data: new Uint8ClampedArray(Buffer.from(drawn.data, "base64")),
    height: drawn.height,
    width: drawn.width,
  };
}

/** Pixels as a PNG, encoded by the page. */
async function encodePng(page: Page, pixels: Pixels): Promise<Buffer> {
  const url: string = await page.evaluate(
    ({ data, height, width }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      const bytes = Uint8ClampedArray.from(atob(data), (char) =>
        char.charCodeAt(0),
      );
      context.putImageData(new ImageData(bytes, width, height), 0, 0);
      return canvas.toDataURL("image/png");
    },
    {
      data: Buffer.from(pixels.data).toString("base64"),
      height: pixels.height,
      width: pixels.width,
    },
  );
  return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
}

function dataUrl(bytes: Buffer, kind: string) {
  const type = kind === "svg" ? "image/svg+xml" : "image/png";
  return `data:${type};base64,${bytes.toString("base64")}`;
}

function sameInk(a: IconInk | undefined, b: IconInk | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body></body>");
  const looks: ShippedLooks = {};
  const cutouts = new Set<string>();
  await fs.mkdir(CUTOUTS_DIR, { recursive: true });
  try {
    const files = (await fs.readdir(ICONS_DIR)).filter((file) =>
      ICON_FILE.test(file),
    );
    for (const file of files.toSorted()) {
      const [, slug = "", kind = ""] = ICON_FILE.exec(file) ?? [];
      const bytes = await fs.readFile(path.join(ICONS_DIR, file));
      const src = dataUrl(bytes, kind);
      const sample = { side: INK_SAMPLE_SIDE, square: true };
      const ink = inkOf(await draw(page, src, { ...sample, scheme: "light" }));
      const darkInk =
        kind === "svg"
          ? inkOf(await draw(page, src, { ...sample, scheme: "dark" }))
          : ink;
      const cutout = whiteTileCutout(
        await draw(page, src, {
          scheme: "dark",
          side: CUT_SIDE,
          square: false,
        }),
      );
      let cutoutInk: IconInk | undefined;
      if (cutout) {
        const png = await encodePng(page, cutout);
        cutoutInk = inkOf(
          await draw(page, dataUrl(png, "png"), { ...sample, scheme: "dark" }),
        );
        if (cutoutInk) {
          await fs.writeFile(path.join(CUTOUTS_DIR, `${slug}.png`), png);
          cutouts.add(`${slug}.png`);
        }
      }
      looks[file] = {
        ...(cutoutInk && { cutoutInk }),
        ...(!sameInk(darkInk, ink) && { darkInk: darkInk ?? null }),
        digest: createHash("sha256").update(bytes).digest("hex"),
        ink: ink ?? null,
      };
    }
  } finally {
    await browser.close();
  }
  for (const file of await fs.readdir(CUTOUTS_DIR)) {
    if (!cutouts.has(file)) {
      await fs.rm(path.join(CUTOUTS_DIR, file));
    }
  }
  await fs.writeFile(
    path.join(ICONS_DIR, SHIPPED_LOOKS_FILE),
    `${JSON.stringify(looks, null, 2)}\n`,
  );
  console.log(
    `measured ${Object.keys(looks).length} icons, ${cutouts.size} with a cutout`,
  );
}

await main();
