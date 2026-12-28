import { execa } from "execa";
import fs from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { FFMPEG_PATH } from "./ffmpeg";
import { pictureAsPng } from "./picture-as-png";
import { measureImage } from "./render-image";

const HEIC_GRID = path.resolve(
  import.meta.dirname,
  "../../fixtures/assets/photo.heic",
);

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

  it("refuses more pixels than asked for, in a format its head does not measure", async () => {
    const tiff = await drawn("scan.tiff", "1000x600");
    expect(measureImage((await fs.readFile(tiff)).subarray(0, 1000))).toBe(
      undefined,
    );
    expect(await sizeRead(tiff, { maxPixels: 100_000 })).toBe("unreadable");
    expect(await sizeRead(tiff)).toBe("png 1000x600");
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
