import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { expect, it, onTestFinished } from "vitest";

import { darklineProgram } from "./darkline-release";

// The app's agent takes `verified: true` as proof that what it redacted is
// gone, so a new release has to earn that here, on what the file still has
// in it rather than on what the page shows.

const DARKLINE = path.resolve(
  import.meta.dirname,
  "../resources/darkline",
  darklineProgram(process.platform),
);

/** Quarters of the picture, by the gray each is filled with. */
const [TOP_LEFT, TOP_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT] = [40, 80, 120, 160];
const SIDE = 40;

/** One gray picture shown twice on a 400 by 200 page, side by side. */
function pictureShownTwice(): Buffer {
  const pixels = Buffer.alloc(SIDE * SIDE);
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      const [left, right] =
        y < SIDE / 2 ? [TOP_LEFT, TOP_RIGHT] : [BOTTOM_LEFT, BOTTOM_RIGHT];
      pixels[y * SIDE + x] = x < SIDE / 2 ? left : right;
    }
  }
  const content =
    "q 200 0 0 200 0 0 cm /Im Do Q q 200 0 0 200 200 0 cm /Im Do Q";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</XObject<</Im 5 0 R>>>>>>",
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    `<</Type/XObject/Subtype/Image/Width ${SIDE}/Height ${SIDE}/ColorSpace/DeviceGray/BitsPerComponent 8/Length ${pixels.length}>>stream\n${pixels.toString("latin1")}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

/**
 * The four quarters' grays in every copy of the picture anywhere in the
 * file's bytes, whether or not a page still uses it.
 */
function picturesIn(pdf: Buffer): number[][] {
  const pictures: number[][] = [];
  for (const { index } of pdf
    .toString("latin1")
    .matchAll(/>>\s*stream\r?\n/g)) {
    const start = pdf.indexOf("\n", pdf.indexOf("stream", index)) + 1;
    let bytes = pdf.subarray(start, pdf.indexOf("endstream", start));
    try {
      bytes = inflateSync(bytes);
    } catch {
      // Stored as it is.
    }
    if (bytes.length >= SIDE * SIDE && bytes.length <= SIDE * SIDE + 2) {
      const at = (x: number, y: number) => bytes[y * SIDE + x] ?? -1;
      pictures.push([at(10, 10), at(30, 10), at(10, 30), at(30, 30)]);
    }
  }
  return pictures;
}

it("takes a redacted area out of the copy of a picture it covers, and leaves the other copy", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "darkline-redaction-"));
  onTestFinished(() => rmSync(dir, { force: true, recursive: true }));
  const [source, redacted] = [
    path.join(dir, "in.pdf"),
    path.join(dir, "out.pdf"),
  ];
  writeFileSync(source, pictureShownTwice());
  expect(picturesIn(readFileSync(source))).toEqual([
    [TOP_LEFT, TOP_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT],
  ]);

  const areas = ["1:0,0,100,100", "1:300,100,100,100"];
  execFileSync(DARKLINE, [
    "redact",
    source,
    ...areas.flatMap((area) => ["--area", area]),
    "-o",
    redacted,
    "--json",
  ]);

  expect(
    picturesIn(readFileSync(redacted)).toSorted(
      (a, b) => (a[0] ?? 0) - (b[0] ?? 0),
    ),
  ).toEqual([
    [0, TOP_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT],
    [TOP_LEFT, TOP_RIGHT, BOTTOM_LEFT, 0],
  ]);
});
