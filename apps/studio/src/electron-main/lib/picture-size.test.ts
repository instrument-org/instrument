import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pictureSize } from "./picture-size";

/** The head of a PNG `width` by `height`: its signature and header chunk. */
function pngHead(width: number, height: number) {
  const header = Buffer.alloc(25);
  header.write("\u0089PNG\r\n\u001A\n", 0, "latin1");
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.alloc(13)]);
}

/** A JPEG `width` by `height` whose EXIF says to show it turned by `orientation`. */
function jpegHead(width: number, height: number, orientation: number) {
  const exif = Buffer.from([
    ...Buffer.from("Exif\0\0", "latin1"),
    // TIFF header, big-endian, first directory at 8.
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    // One entry: Orientation, SHORT, count 1.
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    // No next directory.
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(exif.length + 2, 2);
  const frame = Buffer.alloc(19);
  frame.writeUInt16BE(0xffc0, 0);
  frame.writeUInt16BE(17, 2);
  frame.writeUInt8(8, 4);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  frame.writeUInt8(3, 9);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app1,
    exif,
    frame,
    Buffer.from([0xff, 0xd9]),
  ]);
}

describe("pictureSize", () => {
  let folder: string;
  beforeAll(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "picture-size-"));
  });
  afterAll(async () => {
    await fs.rm(folder, { force: true, recursive: true });
  });

  it("reads a picture's size from the head of its file", async () => {
    const file = path.join(folder, "wide.png");
    await fs.writeFile(file, pngHead(1600, 900));
    expect(await pictureSize(file)).toEqual({ height: 900, width: 1600 });
  });

  it("turns a photo its EXIF shows on its side", async () => {
    const file = path.join(folder, "portrait.jpg");
    await fs.writeFile(file, jpegHead(4032, 3024, 6));
    expect(await pictureSize(file)).toEqual({ height: 4032, width: 3024 });
  });

  it("reads a picture again once it has changed", async () => {
    const file = path.join(folder, "redrawn.png");
    await fs.writeFile(file, pngHead(10, 10));
    expect(await pictureSize(file)).toEqual({ height: 10, width: 10 });
    await fs.writeFile(file, pngHead(20, 10));
    // A rewrite within the clock's tick is told apart by its length.
    await fs.appendFile(file, Buffer.alloc(1));
    expect(await pictureSize(file)).toEqual({ height: 10, width: 20 });
  });

  it("leaves a HEIC photo to the browser", async () => {
    const file = path.join(folder, "photo.heic");
    await fs.writeFile(file, pngHead(10, 10));
    expect(await pictureSize(file)).toBeNull();
  });
});
