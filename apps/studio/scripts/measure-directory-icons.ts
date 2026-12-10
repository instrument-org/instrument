/**
 * Measures every icon the directory ships for how the app draws it on a
 * plate, and writes what it found in each service's folder beside its icon:
 * the `look` in `icon.json` (the icon's ink, in each scheme an SVG draws
 * differently in, with its bytes' digest) and `cutout.png`, the logo of an
 * icon drawn on a white tile cut from the tile for a dark plate. The app
 * reads both as they are, assembled into the folder it ships
 * (`assemble-directory.ts`), so it never reads an icon's pixels to draw it.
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

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { chromium, type Page } from "playwright";
import { z } from "zod";

import {
  INK_SAMPLE_SIDE,
  type IconInk,
  inkOf,
} from "../src/shared/icon-fit.ts";
import {
  CUTOUT_FILE,
  DIRECTORY_DIR,
  directorySlugs,
  ICON_FILES,
  ICON_INFO_FILE,
  writeDirectoryIcons,
} from "../../../packages/workspace/scripts/assemble-directory.ts";
import { type ShippedIconLooksSchema } from "../src/shared/icon-look.ts";
import {
  CUT_SIDE,
  type Pixels,
  whiteTileCutout,
} from "../src/shared/white-tile-cutout.ts";

type ShippedLook = z.output<typeof ShippedIconLooksSchema>[string];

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
  let measured = 0;
  let cutouts = 0;
  try {
    for (const slug of directorySlugs()) {
      const folder = path.join(DIRECTORY_DIR, slug);
      const name = ICON_FILES.find((file) =>
        existsSync(path.join(folder, file)),
      );
      if (name === undefined) {
        continue;
      }
      const kind = path.extname(name).slice(1);
      const bytes = await fs.readFile(path.join(folder, name));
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
      const cutoutFile = path.join(folder, CUTOUT_FILE);
      if (cutout) {
        const png = await encodePng(page, cutout);
        cutoutInk = inkOf(
          await draw(page, dataUrl(png, "png"), { ...sample, scheme: "dark" }),
        );
        if (cutoutInk) {
          await fs.writeFile(cutoutFile, png);
          cutouts += 1;
        }
      }
      if (!cutoutInk) {
        await fs.rm(cutoutFile, { force: true });
      }
      const look: ShippedLook = {
        ...(cutoutInk && { cutoutInk }),
        ...(!sameInk(darkInk, ink) && { darkInk: darkInk ?? null }),
        digest: createHash("sha256").update(bytes).digest("hex"),
        ink: ink ?? null,
      };
      // The rest of the file is where the icon came from, which the
      // refresh script reads.
      const infoFile = path.join(folder, ICON_INFO_FILE);
      const info = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(await fs.readFile(infoFile, "utf8")));
      await fs.writeFile(
        infoFile,
        `${JSON.stringify({ ...info, look }, null, 2)}\n`,
      );
      measured += 1;
    }
  } finally {
    await browser.close();
  }
  // In the formatter's layout, which the format hook and `pnpm fix` hold
  // the files to.
  execFileSync("oxfmt", ["--disable-nested-config", DIRECTORY_DIR], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  writeDirectoryIcons();
  console.log(`measured ${measured} icons, ${cutouts} with a cutout`);
}

await main();
