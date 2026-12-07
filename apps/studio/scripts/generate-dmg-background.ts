/**
 * Draws the Mac disk image's window background, `build/background.png` and
 * `build/background@2x.png`, from the page below and the positions in
 * `electron-builder/dmg-layout.ts`. electron-builder joins the pair into one
 * HiDPI TIFF, so the window is sharp on a Retina display.
 *
 * The picture is a plain gradient in the brand's tints, `--brand-200` at the
 * top to `--brand-25` at the bottom of what Finder shows, a line saying
 * what to do in SF Pro, and a teal marker-drawn arrow from the app to
 * Applications. Playwright's Chromium draws it, so the line is set as the
 * system sets type.
 *
 * Finder draws the icon labels over this image in black on a light picture,
 * in dark mode too, so the ground under them stays light enough for black at
 * 4.5:1 or better. Each run measures that and fails when it falls short.
 *
 * Requires macOS (SF Pro is the system font, and sips draws the Applications
 * folder for the preview), ImageMagick, and Playwright's Chromium
 * (`pnpm exec playwright install chromium`).
 *
 * Usage:
 *   node scripts/generate-dmg-background.ts
 *   node scripts/generate-dmg-background.ts --preview <dir>
 *     also writes what the mounted window looks like
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { type Browser, chromium } from "playwright";

import { DMG_LAYOUT } from "../electron-builder/dmg-layout.ts";

const studioDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const build = (name: string) => path.join(studioDir, "build", name);

const { appIcon, applicationsIcon, height, iconSize, width } = DMG_LAYOUT;

// Top to bottom, `--brand-200` to `--brand-25`. Finder never shows the
// picture's bottom title bar's worth (see `dmg-layout.ts`), so the gradient
// reaches its bottom color where the window ends.
const GROUND = { bottom: "#f1f4f2", top: "#9dbfb6" };
const SHOWN_HEIGHT = height - 32;

// What to do, centered across the window above the icons. `top` is where the
// text's box starts, in points.
// `color` is `--brand-900` partly clear, so the teal behind shows through
// and the line takes its hue instead of sitting on it in gray.
const HEADLINE = {
  color: "rgb(8 44 40 / 72%)",
  size: 16,
  text: "Drag Instrument into your Applications folder to install it",
  top: 54,
};

// The arrow, drawn as a marker would: a shaft that thickens from a round tail
// along a slight sag into the tip, and a head of two rounded strokes. In
// `--brand-300`, fading in from clear at the tail so it melts into whatever
// ground is behind it, and solid from `solidFrom` of the way along to the tip.
// Measures are in points; `sag` is how far the shaft's middle dips below the
// line from tail to tip, `tilt` turns the whole arrow about its middle
// (negative lifts the tip), `scale` sizes all of it about the same point, and
// `shift` moves it off the midpoint between the icons, since Finder draws the
// app's artwork well inside its box and the folder nearly to the edge.
const ARROW = {
  barb: { back: 12.5, spread: 10.5, width: 3.67 },
  color: "#6ca89c",
  length: 92,
  sag: 3,
  scale: 1.155,
  shift: -16,
  solidFrom: 0.75,
  tilt: -1,
  width: { tail: 1.73, tip: 3.37 },
};

function cubic(
  points: [number, number][],
  t: number,
): { x: number; y: number } {
  const u = 1 - t;
  const weights = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return {
    x: points.reduce((sum, [x], i) => sum + x * (weights[i] ?? 0), 0),
    y: points.reduce((sum, [, y], i) => sum + y * (weights[i] ?? 0), 0),
  };
}

function arrow() {
  const middle = (appIcon.x + applicationsIcon.x) / 2 + ARROW.shift;
  const from = middle - ARROW.length / 2;
  const to = middle + ARROW.length / 2;
  const y = appIcon.y;
  const shaft: [number, number][] = [
    [from, y - 2.5],
    [from + ARROW.length * 0.4, y + ARROW.sag],
    [from + ARROW.length * 0.75, y + ARROW.sag * 0.75],
    [to, y],
  ];
  // The shaft's outline: each side offset from the curve by half the width
  // there, out along one side and back along the other.
  const steps = 60;
  const sides: { x: number; y: number }[][] = [[], []];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const here = cubic(shaft, t);
    const ahead = cubic(shaft, Math.min(1, t + 0.001));
    const behind = cubic(shaft, Math.max(0, t - 0.001));
    const dx = ahead.x - behind.x;
    const dy = ahead.y - behind.y;
    const length = Math.hypot(dx, dy);
    const half =
      (ARROW.width.tail +
        (ARROW.width.tip - ARROW.width.tail) * Math.sin((t * Math.PI) / 2)) /
      2;
    sides[0]?.push({
      x: here.x - (dy / length) * half,
      y: here.y + (dx / length) * half,
    });
    sides[1]?.push({
      x: here.x + (dy / length) * half,
      y: here.y - (dx / length) * half,
    });
  }
  const outline = [...(sides[0] ?? []), ...(sides[1] ?? []).reverse()]
    .map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join("");
  const { back, spread } = ARROW.barb;
  const head = [
    `M${to - back},${y - spread}`,
    `Q${to - back * 0.4},${y - spread * 0.35} ${to},${y}`,
    `Q${to - back * 0.42},${y + spread * 0.45} ${to - back - 0.5},${y + spread + 0.5}`,
  ].join("");
  return `<defs>
    <linearGradient id="teal" gradientUnits="userSpaceOnUse" x1="${from}" y1="0" x2="${to}" y2="0">
      <stop offset="0" stop-color="${ARROW.color}" stop-opacity="0"/>
      <stop offset="${ARROW.solidFrom}" stop-color="${ARROW.color}"/>
    </linearGradient>
  </defs>
  <g transform="translate(${middle} ${y}) rotate(${ARROW.tilt}) scale(${ARROW.scale}) translate(${-middle} ${-y})">
  <path d="${outline}Z" fill="url(#teal)"/>
  <circle cx="${from}" cy="${y - 2.5}" r="${ARROW.width.tail / 2}" fill="url(#teal)"/>
  <path d="${head}" fill="none" stroke="url(#teal)" stroke-width="${ARROW.barb.width}" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
}

function page() {
  return `<!doctype html>
<style>
  * { margin: 0; }
  body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    position: relative;
    background: linear-gradient(${GROUND.top}, ${GROUND.bottom} ${SHOWN_HEIGHT}px);
    -webkit-font-smoothing: antialiased;
  }
  h1 {
    position: absolute;
    top: ${HEADLINE.top}px;
    inset-inline: 0;
    text-align: center;
    color: ${HEADLINE.color};
    font: 500 ${HEADLINE.size}px system-ui;
    letter-spacing: -0.005em;
  }
  svg { position: absolute; inset: 0; }
</style>
<h1>${HEADLINE.text}</h1>
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${arrow()}
</svg>
`;
}

function run(cmd: string, args: string[]) {
  return execFileSync(cmd, args, {
    stdio: ["ignore", "pipe", "inherit"],
  }).toString();
}

async function render(
  browser: Browser,
  scale: number,
  out: string,
  scratch: string,
) {
  const shot = path.join(scratch, `background-${scale}x.png`);
  const tab = await browser.newPage({
    deviceScaleFactor: scale,
    viewport: { height, width },
  });
  await tab.setContent(page());
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: shot });
  await tab.close();
  run("magick", [
    shot,
    "-alpha",
    "off",
    // Points per inch, so the 2x image reads as the same size as the 1x one.
    "-units",
    "PixelsPerInch",
    "-density",
    `${72 * scale}`,
    out,
  ]);
}

/** WCAG contrast of black text on the ground under one label. */
function labelContrast(image: string, at: { x: number; y: number }) {
  const strip = { h: 16, w: 80 };
  const hex = run("magick", [
    image,
    "-crop",
    `${strip.w}x${strip.h}+${at.x - strip.w / 2}+${at.y + iconSize / 2 + 6}`,
    "-scale",
    "1x1!",
    "-format",
    "%[hex:p{0,0}]",
    "info:",
  ]).trim();
  const channel = (i: number) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return {
    black: (luminance + 0.05) / 0.05,
    hex: `#${hex.slice(0, 6)}`,
  };
}

/**
 * The window as Finder shows it: the 2x background with the app icon and the
 * Applications folder at their configured places, labels in black.
 */
function preview(dir: string, scratch: string) {
  mkdirSync(dir, { recursive: true });
  const scale = 2;
  const size = iconSize * scale;
  const folder = path.join(scratch, "applications.png");
  run("sips", [
    "-s",
    "format",
    "png",
    "-z",
    `${size}`,
    `${size}`,
    "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/ApplicationsFolderIcon.icns",
    "--out",
    folder,
  ]);
  const items = [
    { file: build("icon.png"), label: "Instrument", ...appIcon },
    { file: folder, label: "Applications", ...applicationsIcon },
  ];
  const args = [build("background@2x.png")];
  for (const item of items) {
    const left = (item.x - iconSize / 2) * scale;
    const top = (item.y - iconSize / 2) * scale;
    args.push(
      "(",
      item.file,
      "-resize",
      `${size}x${size}`,
      ")",
      "-gravity",
      "NorthWest",
      "-geometry",
      `+${left}+${top}`,
      "-composite",
      "-font",
      "/System/Library/Fonts/SFNS.ttf",
      "-pointsize",
      `${DMG_LAYOUT.iconTextSize * scale}`,
      "-fill",
      "black",
      // North gravity measures x from the image's center line.
      "-gravity",
      "North",
      "-annotate",
      `${item.x - width / 2 >= 0 ? "+" : ""}${(item.x - width / 2) * scale}+${(item.y + iconSize / 2 + 5) * scale}`,
      item.label,
    );
  }
  args.push(path.join(dir, "dmg-window.png"));
  run("magick", args);
}

const scratch = mkdtempSync(path.join(tmpdir(), "dmg-background-"));
const browser = await chromium.launch();
try {
  await render(browser, 1, build("background.png"), scratch);
  await render(browser, 2, build("background@2x.png"), scratch);
  for (const [name, at] of [
    ["Instrument", appIcon],
    ["Applications", applicationsIcon],
  ] as const) {
    const { black, hex } = labelContrast(build("background.png"), at);
    console.log(`${name} on ${hex}: black ${black.toFixed(2)}`);
    if (black < 4.5) {
      throw new Error(`The ground under “${name}” is under 4.5:1 for a label`);
    }
  }
  const previewAt = process.argv.indexOf("--preview");
  if (previewAt !== -1) {
    const dir = process.argv[previewAt + 1];
    if (!dir) throw new Error("--preview takes a folder");
    preview(path.resolve(dir), scratch);
  }
} finally {
  await browser.close();
  rmSync(scratch, { force: true, recursive: true });
}
