// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so scripts/land.sh always runs it.
// turn end: apps/studio/src/client/** with \dv(h|w|max|min)\b|[hw]-screen|--radix-
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { dialogMaxSize, zoomMaxSize } from "./use-app-zoom";

const CLIENT_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

// A viewport unit written anywhere below the app is a length the surrounding
// element's own `zoom` does not rescale, so `100vh` on a self-zoomed element
// renders `zoom x` the window and hangs off the screen. Dividing by the zoom
// factor in scope is what makes it mean "a share of the real window" again.
//
// The two names differ by who applies the zoom: `--app-zoom` on the root that
// zooms the whole tree, `--content-zoom` on a portalled element that zooms
// itself. Either one present means the author accounted for it.
const ZOOM_DIVISORS = ["var(--content-zoom)", "var(--app-zoom)"];

const VIEWPORT_UNIT = /[\d.]+v(?:h|w|max|min)\b/g;

// The same length written as a utility class, where no divisor can be spelled:
// `h-screen` is `100vh`, so a window drawn with one is the whole window times
// the zoom it is drawn at. Inside the zoomed root the window is already what
// `h-full` measures against, and outside it nothing in this app is laid out.
const VIEWPORT_UTILITY = /\b(?:max-|min-)?[hw]-screen\b/g;

// What Radix measures of a trigger, an anchor or the room around them is in
// on-screen px, and the content reading it zooms itself, so it is divided too.
const RADIX_LENGTH = /--radix-[a-z-]+-(?:height|width)\b/g;

/** Quote characters, which bound the expression a match can belong to. */
const QUOTES = ['"', "'", "`"];

/**
 * The Tailwind arbitrary value or CSS expression a match sits inside.
 *
 * Climbs out through nested CSS functions rather than stopping at the innermost
 * bracket, because the divisor answering for a unit is written outside them: a
 * length written as a `var()` fallback is divided by the `calc()` around that
 * `var()`, and reading the `var()` alone would report it as unanswered for. The
 * climb stops at the string the match is written in, so an expression can never
 * be excused by code that merely sits near it.
 */
function enclosingExpression(source: string, index: number) {
  const literal = Math.max(
    ...QUOTES.map((quote) => source.lastIndexOf(quote, index)),
  );
  let start = index;
  let end = index;
  let from = index;

  for (;;) {
    const open = Math.max(
      source.lastIndexOf("[", from),
      source.lastIndexOf("(", from),
    );
    if (open === -1 || open < literal) {
      break;
    }
    const closers = [source.indexOf("]", end), source.indexOf(")", end)].filter(
      (at) => at !== -1,
    );
    start = open;
    end = closers.length > 0 ? Math.min(...closers) + 1 : end;
    // A `[` is the Tailwind arbitrary value, which is as far out as an
    // expression goes. A `(` with a name in front of it is a CSS function,
    // which may be nested in another one.
    if (source[start] === "[" || !/[\w-]$/.test(source.slice(0, start))) {
      break;
    }
    from = start - 1;
  }

  return source.slice(start, end);
}

function sourceFiles(dir: string, { withVendored = false } = {}): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Vendored from a component registry and kept as it arrived; the viewer
      // dialogs its viewport units size never open here, since every use of
      // it hands `onFileOpen` the product's own viewer.
      return entry.name === "extend" && !withVendored
        ? []
        : sourceFiles(full, { withVendored });
    }
    // Test files stand up deliberately wrong markup -- oversized boxes, class
    // strings fed to `cn()` as data -- which is the opposite of a claim about
    // what the app renders. `use-app-zoom.ts` is where the divisor is built, so
    // it holds the only bare viewport units in the renderer by construction.
    return /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      entry.name !== "use-app-zoom.ts"
      ? [full]
      : [];
  });
}

// Prose explaining a length is not a length. Comments here describe what a
// third-party default does and what the code overrides it with, and reading
// them as markup makes the check unfixable without deleting the explanation.
function withoutComments(source: string) {
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .replaceAll(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("zoomMaxSize", () => {
  it("caps an intrinsic size by the window", () => {
    expect(zoomMaxSize("width", "32rem")).toMatchInlineSnapshot(
      `"min(32rem, calc((100vw - 2rem) / var(--content-zoom)))"`,
    );
  });

  it("falls back to the window when nothing intrinsic is asked for", () => {
    expect(zoomMaxSize("height")).toMatchInlineSnapshot(
      `"calc((100vh - 2rem) / var(--content-zoom))"`,
    );
  });
});

describe("dialogMaxSize", () => {
  it("caps an intrinsic size by the window less a toolbar band each side", () => {
    expect(dialogMaxSize("width", "70rem")).toMatchInlineSnapshot(
      `"min(70rem, calc(100vw / var(--content-zoom) - 80px))"`,
    );
  });
});

describe("viewport units in the renderer", () => {
  it("are always divided by the zoom factor in scope", () => {
    const offenders = sourceFiles(CLIENT_DIR).flatMap((file) => {
      const source = withoutComments(fs.readFileSync(file, "utf8"));
      return [...source.matchAll(VIEWPORT_UNIT)]
        .filter((match) => {
          const expression = enclosingExpression(source, match.index);
          return !ZOOM_DIVISORS.some((divisor) => expression.includes(divisor));
        })
        .map(
          (match) =>
            `${path.relative(CLIENT_DIR, file)}: ${enclosingExpression(source, match.index)}`,
        );
    });

    expect(offenders).toEqual([]);
  });

  it("are divided where Radix measures them", () => {
    const offenders = sourceFiles(CLIENT_DIR, { withVendored: true }).flatMap(
      (file) => {
        const source = withoutComments(fs.readFileSync(file, "utf8"));
        return [...source.matchAll(RADIX_LENGTH)]
          .map((match) => enclosingExpression(source, match.index))
          .filter((expression) => !expression.includes("var(--content-zoom)"))
          .map(
            (expression) => `${path.relative(CLIENT_DIR, file)}: ${expression}`,
          );
      },
    );

    expect(offenders).toEqual([]);
  });

  it("are never asked for by a viewport utility class", () => {
    const offenders = sourceFiles(CLIENT_DIR).flatMap((file) => {
      const source = withoutComments(fs.readFileSync(file, "utf8"));
      return [...source.matchAll(VIEWPORT_UTILITY)].map(
        (match) => `${path.relative(CLIENT_DIR, file)}: ${match[0]}`,
      );
    });

    expect(offenders).toEqual([]);
  });
});
