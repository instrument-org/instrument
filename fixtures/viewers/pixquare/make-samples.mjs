// Writes two small .px files into a folder: `Lantern.px`, three layers over
// four frames drawn here (no one's artwork), and `Lantern (cut short).px`, the
// same file cut off partway, which the viewer fails on.
//
//   node fixtures/viewers/pixquare/make-samples.mjs <folder>

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SIZE = 16;
const FRAMES = 4;

const u8 = (v) => Buffer.from([v]);
const u16 = (v) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v);
  return b;
};
const u32 = (v) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v);
  return b;
};
const u64 = (v) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};
const text = (v) => Buffer.from(v, "utf8");
const list = (items) => Buffer.concat([u64(items.length), ...items]);
const header = (length, ...fields) => {
  const b = Buffer.alloc(length);
  Buffer.concat(fields).copy(b);
  return b;
};
const HALF_ONE = u16(0x3c00);
const HALF_TWO = u16(0x4000);

// A record: its header (the content's size first), then the content.
const entry = (type, id) => {
  const content = Buffer.concat([u8(id.length), text(id)]);
  return Buffer.concat([header(16, u32(content.length), u8(type)), content]);
};

function frame(id, contentId, duration) {
  const content = Buffer.concat([
    text(id),
    u32(duration),
    u8(0),
    text(contentId),
    HALF_TWO,
    u16(0),
    u64(0),
  ]);
  return Buffer.concat([
    header(32, u32(content.length), u8(id.length), u8(contentId.length)),
    content,
  ]);
}

function layer(id, name, frames) {
  const content = Buffer.concat([
    text(id),
    text(name),
    list(frames),
    HALF_ONE,
    u8(1),
    u8(0),
    u8(0),
    u8(0), // visible, locked, selected, alpha locked
    u16(0),
    u8(0),
    list([]),
    list([]),
    Buffer.alloc(4),
    list([]),
  ]);
  return Buffer.concat([
    header(32, u32(content.length), u8(id.length), u8(name.length), u8(0x09)),
    content,
  ]);
}

function frameContent(id, pixels) {
  const compressed = zlib.deflateSync(pixels).subarray(0, -4); // no Adler-32, as Pixquare writes
  const content = Buffer.concat([text(id), compressed]);
  return Buffer.concat([
    header(
      32,
      u64(content.length),
      u8(id.length),
      u32(pixels.length),
      u32(compressed.length),
      u8(1),
    ),
    content,
  ]);
}

/** A canvas of premultiplied RGBA, painted by `paint(x, y)` returning [r, g, b, a] or nothing. */
function pixels(paint) {
  const out = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const color = paint(x, y);
      if (!color) continue;
      const [r, g, b, a] = color;
      out.set(
        [
          Math.round((r * a) / 255),
          Math.round((g * a) / 255),
          Math.round((b * a) / 255),
          a,
        ],
        (y * SIZE + x) * 4,
      );
    }
  }
  return out;
}

const sky = pixels(() => [32, 40, 72, 255]);
const lantern = pixels((x, y) => {
  if (y === 2 && x >= 6 && x <= 9) return [60, 50, 40, 255];
  if (y >= 3 && y <= 12 && (x === 5 || x === 10)) return [60, 50, 40, 255];
  if ((y === 3 || y === 12) && x >= 5 && x <= 10) return [60, 50, 40, 255];
  return undefined;
});
const glow = (step) =>
  pixels((x, y) => {
    if (x < 6 || x > 9 || y < 4 || y > 11) return undefined;
    const flicker = [255, 210, 240, 190][step];
    const tip = y < 4 + ((step + 1) % 3);
    return tip ? undefined : [flicker, Math.round(flicker * 0.7), 40, 230];
  });

const ids = Array.from({ length: FRAMES }, (_, i) => `f${i}`);
const contents = [
  frameContent("sky", sky),
  frameContent("lantern", lantern),
  ...ids.map((id, i) => frameContent(`glow-${id}`, glow(i))),
];
const layers = [
  layer(
    "L-sky",
    "Sky",
    ids.map((id) => frame(id, "sky", 150)),
  ),
  layer(
    "L-glow",
    "Flame",
    ids.map((id) => frame(id, `glow-${id}`, 150)),
  ),
  layer(
    "L-lantern",
    "Lantern",
    ids.map((id) => frame(id, "lantern", 150)),
  ),
];
const artId = "lantern";
const content = Buffer.concat([
  text(artId),
  u32(SIZE),
  u32(SIZE),
  list([entry(0, "L-sky"), entry(0, "L-glow"), entry(0, "L-lantern")]),
  list([]),
  list(layers),
  list(contents),
  list([]),
  list([]),
  list([]),
  list([]),
  list([]),
  list([]),
  list([]),
  list([]),
  u8(0),
]);
const file = Buffer.concat([
  header(64, u64(content.length), u8(artId.length), u16(2)),
  content,
]);

const folder = process.argv[2];
if (!folder) {
  throw new Error("Name the folder to write the samples into");
}
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, "Lantern.px"), file);
fs.writeFileSync(
  path.join(folder, "Lantern (cut short).px"),
  file.subarray(0, Math.floor(file.length * 0.6)),
);
console.log(`Wrote Lantern.px and Lantern (cut short).px into ${folder}`);
