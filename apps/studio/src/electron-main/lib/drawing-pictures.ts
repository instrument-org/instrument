import { app } from "electron";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { pruneThumbnails } from "./file-thumbnails";

/**
 * `.excalidraw` drawings as the renderer exported them to SVG
 * (`drawing-picture.tsx`), kept so a drawing drawn once shows at once on
 * every mount and launch after it, with no Excalidraw bundle loaded and no
 * export run. The export needs the bundle, so the renderer draws and this
 * only keeps.
 *
 * Kept by a digest of the drawing's JSON and the theme it was drawn in, so a
 * drawing written since is a new name and drawn again, whatever URL it was
 * read from. Pruned as the thumbnails are.
 */

/** Part of the key, so pictures exported before a change to how they are exported are drawn again. */
const DRAWING = "1";
const KEEP = {
  bytes: 64 * 1024 * 1024,
  count: 1000,
  ms: 60 * 24 * 60 * 60 * 1000,
};

export interface DrawingPictureDeps {
  dir: string;
}

/** Where they are kept, beside the thumbnails. */
export function drawingPictureDeps(): DrawingPictureDeps {
  return { dir: path.join(app.getPath("userData"), "drawing-pictures") };
}

let written = 0;

function pictureFile(
  deps: DrawingPictureDeps,
  digest: string,
  theme: "dark" | "light",
) {
  const key = createHash("sha256")
    .update(`${digest}\0${theme}\0${DRAWING}`)
    .digest("hex");
  return path.join(deps.dir, `${key}.svg`);
}

/** The SVG kept for the drawing whose JSON has this digest, or null where none is. */
export async function keptDrawingPicture(
  digest: string,
  theme: "dark" | "light",
  deps: DrawingPictureDeps,
): Promise<null | string> {
  return fs
    .readFile(pictureFile(deps, digest, theme), "utf8")
    .catch(() => null);
}

/** Keeps the SVG the renderer exported for the drawing whose JSON has this digest. */
export async function keepDrawingPicture(
  digest: string,
  theme: "dark" | "light",
  svg: string,
  deps: DrawingPictureDeps,
) {
  const file = pictureFile(deps, digest, theme);
  await fs.mkdir(deps.dir, { recursive: true });
  // Written aside and renamed, so a read never sees half a picture.
  const partial = `${file}.${randomUUID()}.partial`;
  await fs.writeFile(partial, svg);
  await fs.rename(partial, file);
  written += 1;
  if (written % 50 === 1) {
    void pruneThumbnails(deps.dir, KEEP);
  }
}
