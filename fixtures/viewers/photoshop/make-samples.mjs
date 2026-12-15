// Writes layered Photoshop files into a folder, drawn here (no one's artwork):
//
// - `Sunset poster.psd`: groups (one closed), a raster mask, a hidden layer,
//   a text layer, multiply and screen blending, opacity, and a layer clipped
//   to the one below, with the composite Photoshop would save beside it.
// - `Sunset poster (layers only).psd`: the same layers with no saved
//   composite, as Photoshop writes with "Maximize Compatibility" off, so a
//   reader has to draw the layers itself.
// - `Sunset poster (cut short).psd`: the first file cut off partway, which
//   the viewer fails on.
//
// The writer is ag-psd, read out of the viewer's own `index.html`, so this
// needs nothing installed.
//
//   node fixtures/viewers/photoshop/make-samples.mjs <folder>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = process.argv[2];
if (!folder) throw new Error("Name a folder to write the samples into");

const html = fs.readFileSync(path.join(here, "viewer", "index.html"), "utf8");
const library = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
const agPsd = new Function(`${library}; return agPsd;`)();

const WIDTH = 960;
const HEIGHT = 640;

// A picture the size of the canvas, RGBA, transparent.
const blank = () => new Uint8ClampedArray(WIDTH * HEIGHT * 4);
function paint(pixels, test, [r, g, b, a = 255]) {
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const coverage = test(x, y);
      if (!coverage) continue;
      const p = (y * WIDTH + x) * 4;
      pixels[p] = r;
      pixels[p + 1] = g;
      pixels[p + 2] = b;
      pixels[p + 3] = Math.round(a * Math.min(1, coverage));
    }
  }
  return pixels;
}
const disc = (cx, cy, radius) => (x, y) =>
  Math.max(0, Math.min(1, radius - Math.hypot(x - cx, y - cy) + 0.5));

const sky = blank();
for (let y = 0; y < HEIGHT; y++) {
  const t = y / HEIGHT;
  for (let x = 0; x < WIDTH; x++) {
    const p = (y * WIDTH + x) * 4;
    sky[p] = 40 + 210 * t;
    sky[p + 1] = 40 + 90 * t;
    sky[p + 2] = 120 - 40 * t;
    sky[p + 3] = 255;
  }
}
const sun = paint(blank(), disc(480, 420, 150), [255, 200, 80]);
const glow = paint(blank(), disc(480, 420, 230), [255, 140, 60, 140]);
const stripes = paint(
  blank(),
  (x, y) => Math.floor(y / 14) % 2 === 0,
  [200, 60, 90],
);
const hills = paint(
  blank(),
  (x, y) => y > 470 + 40 * Math.sin(x / 90) - 30 * Math.cos(x / 37),
  [40, 30, 70],
);
const haze = paint(blank(), (x, y) => y > 380 && y < 520, [120, 150, 220]);
const sketch = paint(
  blank(),
  (x, y) => Math.abs(x - y) < 2 || Math.abs(WIDTH - x - y) < 2,
  [0, 0, 0],
);
const birds = paint(
  blank(),
  (x, y) =>
    [
      [300, 200],
      [340, 180],
      [620, 230],
    ].some(
      ([bx, by]) =>
        Math.abs(y - by - Math.abs(x - bx) * 0.5) < 2.5 &&
        Math.abs(x - bx) < 18,
    ),
  [20, 20, 40],
);

// "SUNSET" in a 5 × 7 pixel font, each dot 8 px.
const FONT = {
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
};
const TEXT = "SUNSET";
const DOT = 8;
const textLeft = (WIDTH - TEXT.length * 6 * DOT) / 2;
const textTop = 64;
const title = paint(
  blank(),
  (x, y) => {
    const column = Math.floor((x - textLeft) / DOT);
    const row = Math.floor((y - textTop) / DOT);
    if (column < 0 || row < 0 || row >= 7) return 0;
    const letter = FONT[TEXT[Math.floor(column / 6)]];
    return letter?.[row][column % 6] === "1" ? 1 : 0;
  },
  [255, 245, 230],
);

// A mask is gray: white shows, black hides. This one shows the stripes inside the sun only.
const sunMask = paint(blank(), () => 1, [0, 0, 0]);
paint(sunMask, disc(480, 420, 150), [255, 255, 255]);

const full = { top: 0, left: 0, bottom: HEIGHT, right: WIDTH };
const image = (data) => ({ width: WIDTH, height: HEIGHT, data });
const layer = (name, data, more = {}) => ({
  name,
  ...full,
  blendMode: "normal",
  opacity: 1,
  imageData: image(data),
  ...more,
});

// Bottom first, as a PSD lists them.
const children = [
  layer("Sky", sky),
  {
    name: "Sun",
    opened: true,
    blendMode: "pass through",
    opacity: 1,
    children: [
      layer("Glow", glow, { blendMode: "screen", opacity: 0.7 }),
      layer("Disc", sun),
      layer("Stripes", stripes, {
        blendMode: "multiply",
        opacity: 0.5,
        mask: { ...full, defaultColor: 0, imageData: image(sunMask) },
      }),
    ],
  },
  layer("Hills", hills),
  layer("Haze", haze, { clipping: true, blendMode: "screen", opacity: 0.35 }),
  {
    name: "Details",
    opened: false,
    blendMode: "normal",
    opacity: 0.8,
    children: [layer("Birds", birds)],
  },
  layer("Draft lines", sketch, { hidden: true }),
  layer("Title", title, {
    text: {
      text: TEXT,
      transform: [1, 0, 0, 1, textLeft, textTop + 7 * DOT],
      style: {
        font: { name: "ArialMT" },
        fontSize: 56,
        fillColor: { r: 255, g: 245, b: 230 },
      },
    },
  }),
];

// The composite Photoshop would save: every shown layer, bottom first, with
// the blend modes used above.
const BLEND = {
  normal: (s) => s,
  multiply: (s, d) => (s * d) / 255,
  screen: (s, d) => 255 - ((255 - s) * (255 - d)) / 255,
};
function over(target, source, mode, opacity, clipTo) {
  const blend = BLEND[mode] ?? BLEND.normal;
  for (let p = 0; p < target.length; p += 4) {
    let a = (source[p + 3] / 255) * opacity;
    if (clipTo) a *= clipTo[p + 3] / 255;
    if (!a) continue;
    const below = target[p + 3] / 255;
    const out = a + below * (1 - a);
    for (let c = 0; c < 3; c++) {
      const mixed = below ? blend(source[p + c], target[p + c]) : source[p + c];
      const top = mixed * below + source[p + c] * (1 - below);
      target[p + c] = (top * a + target[p + c] * below * (1 - a)) / out;
    }
    target[p + 3] = out * 255;
  }
}
function masked(data, mask) {
  if (!mask) return data;
  const out = new Uint8ClampedArray(data);
  for (let p = 0; p < out.length; p += 4)
    out[p + 3] = (out[p + 3] * mask.imageData.data[p]) / 255;
  return out;
}
function flatten(nodes, target) {
  let base;
  for (const node of nodes) {
    if (node.hidden) continue;
    if (node.children) {
      if (node.blendMode === "pass through" && node.opacity === 1) {
        flatten(node.children, target);
      } else {
        const group = flatten(node.children, blank());
        over(target, group, node.blendMode, node.opacity);
      }
      base = undefined;
      continue;
    }
    const data = masked(node.imageData.data, node.mask);
    over(
      target,
      data,
      node.blendMode,
      node.opacity,
      node.clipping ? base : undefined,
    );
    if (!node.clipping) base = data;
  }
  return target;
}
const composite = flatten(children, blank());

const write = (psd) => new Uint8Array(agPsd.writePsd(psd));

fs.mkdirSync(folder, { recursive: true });
const poster = write({
  width: WIDTH,
  height: HEIGHT,
  children,
  imageData: image(composite),
});
fs.writeFileSync(path.join(folder, "Sunset poster.psd"), poster);
fs.writeFileSync(
  path.join(folder, "Sunset poster (layers only).psd"),
  write({
    width: WIDTH,
    height: HEIGHT,
    children,
    imageResources: {
      versionInfo: {
        hasRealMergedData: false,
        writerName: "Adobe Photoshop",
        readerName: "Adobe Photoshop",
        fileVersion: 1,
      },
    },
  }),
);
fs.writeFileSync(
  path.join(folder, "Sunset poster (cut short).psd"),
  poster.subarray(0, Math.floor(poster.length / 3)),
);
console.log(`Wrote three samples to ${folder}`);
