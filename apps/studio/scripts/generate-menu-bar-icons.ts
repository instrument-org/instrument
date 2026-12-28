import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The menu bar and tray icon: the app's glyph, plain, or with a still dot of
// the same color cut into its top corner while a chat runs. Each state in
// black, for light taskbars and the Mac's menu bar, whose system tints it, and
// in white, for dark taskbars and Linux top bars. Each at 16px and 32px (@2x).
//
// Run from the repository root:
//   node apps/studio/scripts/generate-menu-bar-icons.ts
// Requires ImageMagick (`magick`).

const studio = path.resolve(import.meta.dirname, "..");
const out = path.join(studio, "resources/menu-bar");
const glyphSource = fs.readFileSync(
  path.join(studio, "src/client/components/brand-icon.tsx"),
  "utf8",
);
const glyphPath = /brandIconGlyphPath =\s*"([^"]+)"/.exec(glyphSource)?.[1];
if (!glyphPath) {
  throw new Error("brand-icon.tsx no longer defines brandIconGlyphPath");
}

// The dot on a 32px canvas: its center, its radius, and the clear ring cut
// around it so it reads apart from the glyph. Small, like the dots other
// menu bar icons wear.
const DOT = { cx: 26.5, cy: 5.5, gap: 2.5, r: 4.6 };

/** Whether each state's icon has the dot. */
const HAS_DOT = { idle: false, working: true } as const;

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "menu-bar-icon-"));
try {
  fs.mkdirSync(out, { recursive: true });
  for (const color of ["black", "white"] as const) {
    const svg = path.join(temporary, `${color}.svg`);
    fs.writeFileSync(
      svg,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="40 40 440 440" width="440" height="440"><path d="${glyphPath}" fill="${color}"/></svg>`,
    );
    for (const [state, hasDot] of Object.entries(HAS_DOT)) {
      const name = `${state}-${color}`;
      const big = path.join(out, `${name}@2x.png`);
      const args = [
        "-background",
        "none",
        svg,
        "-resize",
        "32x32",
        ...(hasDot
          ? [
              "(",
              "-size",
              "32x32",
              "xc:none",
              "-fill",
              "black",
              "-draw",
              `circle ${DOT.cx},${DOT.cy} ${DOT.cx},${DOT.cy - DOT.r - DOT.gap}`,
              ")",
              "-compose",
              "DstOut",
              "-composite",
              "-compose",
              "Over",
              "-fill",
              color,
              "-draw",
              `circle ${DOT.cx},${DOT.cy} ${DOT.cx},${DOT.cy - DOT.r}`,
            ]
          : []),
        big,
      ];
      execFileSync("magick", args);
      execFileSync("magick", [
        big,
        "-resize",
        "16x16",
        path.join(out, `${name}.png`),
      ]);
    }
  }
} finally {
  fs.rmSync(temporary, { force: true, recursive: true });
}
