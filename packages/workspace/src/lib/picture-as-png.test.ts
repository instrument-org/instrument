import { execa } from "execa";
import fs from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { FFMPEG_PATH } from "./ffmpeg";
import { pictureAsPng } from "./picture-as-png";
import { measureImage } from "./render-image";

const asset = (name: string) =>
  path.resolve(import.meta.dirname, "../../fixtures/assets", name);

const HEIC_GRID = asset("photo.heic");
/** Two tiles on their side, clear in the upper half and red below, as macOS writes one. */
const CLEAR_HEIC = asset("cutout.heic");
/** Clear on the left and red on the right. */
const CLEAR_AVIF = asset("cutout.avif");

/** The size of the PNG read from `file`, or why there is none. */
async function sizeRead(
  file: string,
  options?: Parameters<typeof pictureAsPng>[1],
) {
  const result = await pictureAsPng(file, options);
  if (result.state !== "read") {
    return result.state;
  }
  const size = measureImage(result.png);
  return `${size?.format} ${size?.width}x${size?.height}`;
}

/** What shows at a share of a picture's width and height, once read: nothing, red or black. */
async function shownAt(file: string, x: number, y: number) {
  const result = await pictureAsPng(file);
  const { stdout } = await execa(
    FFMPEG_PATH,
    [
      "-v",
      "error",
      "-i",
      "pipe:0",
      "-vf",
      `format=rgba,crop=1:1:iw*${x}:ih*${y}`,
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    {
      encoding: "buffer",
      input: result.state === "read" ? result.png : Buffer.alloc(0),
    },
  );
  const [red = 0, , , alpha] = stdout;
  return alpha === 0 ? "clear" : red > 200 ? "red" : "black";
}

describe("pictureAsPng", () => {
  const dir = withTempDir("picture-as-png");
  const at = (name: string) => path.join(dir.path, name);
  const drawn = async (name: string, size: string) => {
    await execa(FFMPEG_PATH, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${size}:rate=1`,
      "-frames:v",
      "1",
      at(name),
    ]);
    return at(name);
  };

  let heicGrid: Buffer;
  beforeAll(async () => {
    heicGrid = await fs.readFile(HEIC_GRID);
  });

  it("turns a photo the way its own data says to show it", async () => {
    const jpeg = await fs.readFile(await drawn("photo.jpg", "60x40"));
    await fs.writeFile(at("turned.jpg"), turnedOnItsSide(jpeg));
    expect(await sizeRead(at("turned.jpg"))).toBe("png 40x60");
  });

  it("scales a larger picture down, its short side never to nothing", async () => {
    expect(
      await sizeRead(await drawn("strip.png", "2000x2"), { longest: 100 }),
    ).toBe("png 100x1");
    expect(
      await sizeRead(await drawn("small.png", "40x20"), { longest: 100 }),
    ).toBe("png 40x20");
  });

  it("reads the whole of a HEIC photo under a brand its size cannot be read from", async () => {
    const renamed = Buffer.from(heicGrid);
    renamed.write("heim", 8, "latin1");
    await fs.writeFile(at("renamed.heic"), renamed);
    expect(measureImage(renamed)).toBeUndefined();
    const whole = measureImage(heicGrid);
    expect(await sizeRead(at("renamed.heic"))).toBe(
      `png ${whole?.width}x${whole?.height}`,
    );
  });

  it("keeps a phone photo's color profile, which would be dull without it", async () => {
    // Enough of a profile to be told from another: its color space.
    const profile = Buffer.from(`${" ".repeat(16)}RGB wide`, "latin1");
    const box = Buffer.concat([
      Buffer.from([0, 0, 0, profile.length + 12]),
      Buffer.from("colrprof", "latin1"),
      profile,
    ]);
    await fs.writeFile(at("wide.heic"), Buffer.concat([heicGrid, box]));
    const result = await pictureAsPng(at("wide.heic"));
    const png = result.state === "read" ? result.png : Buffer.alloc(0);
    const name = "iCCPICC Profile\0\0";
    const chunk = png.indexOf(name, 0, "latin1");
    expect(chunk).toBe(37);
    expect(
      inflateSync(
        png.subarray(
          chunk + name.length,
          chunk + 4 + png.readUInt32BE(chunk - 4),
        ),
      ),
    ).toEqual(profile);
  });

  // Its tiles read as pictures of their own, so without the grid that puts
  // them together the first one would pass for the photo.
  it("refuses a HEIC photo whose tiles are not put together", async () => {
    const loose = Buffer.from(heicGrid);
    const grid = loose.indexOf("grid", 0, "latin1");
    expect(grid).toBeGreaterThan(0);
    loose.write("grix", grid, "latin1");
    await fs.writeFile(at("loose.heic"), loose);
    expect(await sizeRead(at("loose.heic"))).toBe("unreadable");
  });

  it("keeps what is clear in a HEIC or an AVIF, tiled and turned", async () => {
    expect(await sizeRead(CLEAR_HEIC)).toBe("png 512x1024");
    expect(await shownAt(CLEAR_HEIC, 0.5, 0.25)).toBe("clear");
    expect(await shownAt(CLEAR_HEIC, 0.5, 0.75)).toBe("red");
    expect(await shownAt(CLEAR_AVIF, 0.25, 0.5)).toBe("clear");
    expect(await shownAt(CLEAR_AVIF, 0.75, 0.5)).toBe("red");
  });

  // A phone's portrait keeps how far away everything is as a second picture.
  it("does not take a HEIC photo's depth for what is clear in it", async () => {
    const depth = await fs.readFile(CLEAR_HEIC);
    const alpha = "urn:mpeg:hevc:2015:auxid:1";
    depth.write("2", depth.indexOf(alpha) + alpha.length - 1);
    await fs.writeFile(at("depth.heic"), depth);
    expect(await shownAt(at("depth.heic"), 0.5, 0.25)).toBe("black");
  });

  it("refuses more pixels than asked for, in a format its head does not measure", async () => {
    const tiff = await drawn("scan.tiff", "1000x600");
    expect(measureImage((await fs.readFile(tiff)).subarray(0, 1000))).toBe(
      undefined,
    );
    expect(await sizeRead(tiff, { maxPixels: 100_000 })).toBe("unreadable");
    expect(await sizeRead(tiff)).toBe("png 1000x600");
  });

  // ffmpeg answers for each of these with a black picture and no error.
  it.each([
    ["compressed as a JPEG", { compression: 7 }],
    ["compressed as a JPEG the older way", { compression: 6 }],
    ["in tiles", { isTiled: true }],
    ["compressed as a JPEG, big end first", { compression: 7, isBig: true }],
  ])("refuses a TIFF %s", async (_what, options) => {
    await fs.writeFile(at("scan.tiff"), tiffFile(options));
    expect(await sizeRead(at("scan.tiff"))).toBe("unreadable");
  });

  it("reads a TIFF whose tags come after its pixels, either end first", async () => {
    for (const isBig of [false, true]) {
      // Past what is read of a file's head.
      await fs.writeFile(at("scan.tiff"), tiffFile({ height: 600, isBig }));
      expect(await sizeRead(at("scan.tiff"))).toBe("png 400x600");
    }
  });

  it("refuses a TIFF cut off before or inside its tags", async () => {
    const whole = tiffFile({ compression: 7 });
    for (const length of [4, 9, whole.length - 60]) {
      await fs.writeFile(at("cut.tiff"), whole.subarray(0, length));
      expect(await sizeRead(at("cut.tiff"))).toBe("unreadable");
    }
  });

  it("says a file is no picture, and nothing of one it could not open", async () => {
    await fs.writeFile(at("notes.png"), "words");
    expect(await sizeRead(at("notes.png"))).toBe("unreadable");
    expect(await sizeRead(at("missing.png"))).toBe("unavailable");
    expect(
      await sizeRead(await drawn("stopped.png", "40x20"), {
        signal: AbortSignal.abort(),
      }),
    ).toBe("unavailable");
  });
});

/** A JPEG with EXIF data saying to show it a quarter turn clockwise. */
function turnedOnItsSide(jpeg: Buffer) {
  const exif = Buffer.from(
    "457869660000" +
      "4d4d002a00000008" +
      "0001" +
      "0112000300000001" +
      "00060000" +
      "00000000",
    "hex",
  );
  const marker = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), marker, exif, jpeg.subarray(2)]);
}

/** A gray TIFF 400 pixels wide, its tags after its pixels as most programs write them. */
function tiffFile({
  compression = 1,
  height = 10,
  isBig = false,
  isTiled = false,
}: {
  compression?: number;
  height?: number;
  /** Whether its numbers have their big end first. */
  isBig?: boolean;
  isTiled?: boolean;
}) {
  const width = 400;
  const pixels = Buffer.alloc(width * height * 3, 0x80);
  const number = (value: number, bytes: 2 | 4) => {
    const buffer = Buffer.alloc(bytes);
    if (isBig) {
      buffer.writeUIntBE(value, 0, bytes);
    } else {
      buffer.writeUIntLE(value, 0, bytes);
    }
    return buffer;
  };
  const tags = [
    [256, width],
    [257, height],
    [258, 8],
    [259, compression],
    [262, 2],
    ...(isTiled ? [] : [[273, 8]]),
    [277, 3],
    ...(isTiled
      ? [
          [322, width],
          [323, height],
          [324, 8],
          [325, pixels.length],
        ]
      : [
          [278, height],
          [279, pixels.length],
        ]),
  ] as const;
  return Buffer.concat([
    Buffer.from(isBig ? "MM" : "II"),
    number(42, 2),
    number(8 + pixels.length, 4),
    pixels,
    number(tags.length, 2),
    // Each one number: of two bytes and two to spare where it fits, or of four.
    ...tags.flatMap(([tag = 0, value = 0]) => [
      number(tag, 2),
      number(value > 0xffff ? 4 : 3, 2),
      number(1, 4),
      ...(value > 0xffff
        ? [number(value, 4)]
        : [number(value, 2), Buffer.alloc(2)]),
    ]),
    number(0, 4),
  ]);
}
