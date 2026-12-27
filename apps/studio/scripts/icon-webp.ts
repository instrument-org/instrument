/**
 * Encodes the directory's icons as lossless WebP, a little over half their
 * size as PNGs. An icon is only ever drawn by Chromium, the app's or the
 * browser a sign-in finishes in, and each of them reads WebP.
 *
 * `refresh-directory-icons.ts` runs it over the PNGs it fetched, and
 * `measure-directory-icons.ts` takes `encodeWebp` for the cutouts:
 *   node apps/studio/scripts/icon-webp.ts <folder of PNGs>
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium } from "playwright";

import { type Pixels } from "../src/shared/white-tile-cutout.ts";

/** The ffmpeg the app ships, which `ffmpeg:download` puts here. */
const FFMPEG = path.resolve(
  import.meta.dirname,
  "../resources/ffmpeg/bin",
  process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
);

/**
 * Pixels as a lossless WebP. ffmpeg reads them from a file, since on macOS it
 * cuts a frame over 5 MB short when it comes through a pipe.
 */
export function encodeWebp({ data, height, width }: Pixels): Buffer {
  const dir = mkdtempSync(path.join(tmpdir(), "icon-webp-"));
  try {
    const raw = path.join(dir, "pixels");
    writeFileSync(raw, data);
    return execFileSync(FFMPEG, [
      "-v",
      "error",
      "-xerror",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${width}x${height}`,
      "-i",
      raw,
      "-c:v",
      "libwebp",
      "-pix_fmt",
      "bgra",
      "-lossless",
      "1",
      "-compression_level",
      "6",
      "-quality",
      "100",
      "-frames:v",
      "1",
      "-f",
      "webp",
      "-",
    ]);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/**
 * Writes each PNG of a folder beside it as WebP. Chromium reads them, so a
 * PNG carrying a gamma or a color profile, which ffmpeg passes over, keeps
 * the colors it is drawn in.
 */
async function convertPngs(folder: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const name of await fs.readdir(folder)) {
      if (!name.endsWith(".png")) {
        continue;
      }
      const file = path.join(folder, name);
      const png = await fs.readFile(file, "base64");
      const drawn = await page.evaluate(async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const { naturalHeight: height, naturalWidth: width } = image;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("no 2d context");
        context.drawImage(image, 0, 0);
        let binary = "";
        for (const byte of context.getImageData(0, 0, width, height).data) {
          binary += String.fromCharCode(byte);
        }
        return { data: btoa(binary), height, width };
      }, `data:image/png;base64,${png}`);
      await fs.writeFile(
        file.replace(/\.png$/, ".webp"),
        encodeWebp({
          ...drawn,
          data: new Uint8ClampedArray(Buffer.from(drawn.data, "base64")),
        }),
      );
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const folder = process.argv[2];
  if (!folder) {
    console.error(
      "Usage: node apps/studio/scripts/icon-webp.ts <folder of PNGs>",
    );
    process.exit(2);
  }
  await convertPngs(folder);
}
