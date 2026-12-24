import type { WindowBox } from "../../schemas/window-look";

import { joinedBitmap, joinedPng, type PiecesToJoin } from "./join-pieces.ts";
import { maskedWindow, type WindowPixels } from "./masked-window.ts";
import { type PagePicture, pagePictures } from "./page-pictures.ts";
import { type Bitmap, encodePngInBands } from "./png.ts";

/** The work on pictures the picture worker does, each kind with what it takes and what it answers. */
export interface PictureJobs {
  /** The pieces of a capture taken in several, joined into one image (`joinedBitmap`). */
  join: {
    input: PiecesToJoin;
    output: Bitmap & { iccProfile?: Uint8Array };
  };
  /** The pieces of a capture taken in several, as one PNG (`joinedPng`). */
  joinedPng: { input: PiecesToJoin; output: Uint8Array };
  /** Each page of a PDF as a picture (`pagePictures`). */
  pages: {
    input: { dpi: number; pdf: Uint8Array; wasmPath: string };
    output: PagePicture[];
  };
  /** A bitmap as a PNG, a fast one where it says so (`encodePngInBands`). */
  png: { input: Bitmap & { fast?: boolean }; output: Uint8Array };
  /** A window's frame as a PNG with parts of it blanked and the pointer drawn (`maskedWindow`). */
  window: {
    input: {
      blanked: readonly WindowBox[];
      frame: WindowPixels;
      pointer?: { x: number; y: number };
    };
    output: Uint8Array;
  };
}

export type PictureJobKind = keyof PictureJobs;

/** Does one job, where it is called: in the picture worker, or on the caller's own thread where there is none. */
export async function doPictureJob<K extends PictureJobKind>(
  kind: K,
  input: PictureJobs[K]["input"],
): Promise<PictureJobs[K]["output"]> {
  // Each branch answers its own kind's output, which TypeScript can't narrow
  // `K` to from `kind`.
  const jobs: {
    [Kind in PictureJobKind]: (
      input: PictureJobs[Kind]["input"],
    ) => PictureJobs[Kind]["output"] | Promise<PictureJobs[Kind]["output"]>;
  } = {
    join: joinedBitmap,
    joinedPng,
    pages: pagePictures,
    png: (picture) => encodePngInBands(picture, { fast: picture.fast }),
    window: maskedWindow,
  };
  return await jobs[kind](input);
}

/** The buffers an answer can hand over rather than copy: every byte array in it that has its buffer to itself. */
export function buffersOf(value: unknown): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const visit = (item: unknown) => {
    if (item instanceof Uint8Array) {
      if (
        item.buffer instanceof ArrayBuffer &&
        item.byteOffset === 0 &&
        item.byteLength === item.buffer.byteLength
      ) {
        found.add(item.buffer);
      }
    } else if (Array.isArray(item)) {
      item.forEach(visit);
    } else if (typeof item === "object" && item !== null) {
      Object.values(item).forEach(visit);
    }
  };
  visit(value);
  return [...found];
}
