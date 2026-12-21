type Color = { a: number; b: number; g: number; r: number };

type Finding = {
  background: string;
  color: string;
  element: string;
  ratio: number;
  required: number;
  text: string;
};

/**
 * The text under `root` that reads below WCAG AA (4.5:1, or 3:1 for large
 * text), measured from computed styles.
 *
 * Each piece of text is measured against what the browser paints under it:
 * the elements at the middle of its first line, from `elementsFromPoint`, so a
 * fill positioned behind it from elsewhere in the tree counts (a label laid
 * over a code block sits on the block, not on the reply around it). Each
 * translucent fill is composited over the ones below and faded by its
 * elements' `opacity`, and a gradient is measured at whichever of its stops
 * reads worst. Colors are read back through a canvas, so any notation a
 * computed color comes in (`oklch`, `oklab`, `color-mix`) lands as the sRGB a
 * screen shows.
 *
 * What it can't measure it reports in `unmeasured` rather than passing: text
 * over a picture (`url(...)`), text with a transparent color, and text that
 * something else is drawn over. Disabled controls are left out, as WCAG leaves
 * them out, and so is text nobody can see (`visibility`, `opacity: 0`, a
 * collapsed or clipped box). Text off screen is scrolled to before it is read.
 */
export function lowContrastText(root: Element) {
  const failures: Finding[] = [];
  const unmeasured: { element: string; reason: string; text: string }[] = [];
  const seen = new Set<Element>();

  // Hit testing skips `pointer-events: none`, which is how an overlay
  // that draws words without taking clicks (a code block's label) is built.
  const hitEverything = document.createElement("style");
  hitEverything.textContent = "* { pointer-events: auto !important; }";
  document.head.append(hitEverything);
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      const words = node.textContent?.trim() ?? "";
      if (!(node instanceof Text) || !element || !words || seen.has(element)) {
        continue;
      }
      seen.add(element);
      const text = words.length > 80 ? `${words.slice(0, 80)}…` : words;
      const label = labelOf(element);
      const skip = (reason: string) => {
        unmeasured.push({ element: label, reason, text });
      };

      const point = pointOn(node, element);
      if (!point) {
        continue;
      }
      const style = getComputedStyle(element);
      const ink = readColor(style.color);
      const inkFade = fadeOf(element);
      if (inkFade < 0.05) {
        continue;
      }
      if (ink.a === 0) {
        skip("transparent text");
        continue;
      }

      const stack = document.elementsFromPoint(point.x, point.y);
      const at = stack.indexOf(element);
      const cover = at === -1 ? stack[0] : stack.slice(0, at).find(paints);
      if (cover) {
        skip(`drawn over by ${labelOf(cover)}`);
        continue;
      }

      const fills = stack.slice(at).map(fillsOf);
      const colors = fills.filter((options) => options !== "picture");
      if (colors.length < fills.length) {
        skip("background picture");
        continue;
      }
      let worst: { background: Color; color: Color; ratio: number } | undefined;
      for (const layers of combinations(colors)) {
        // `layers` runs top to bottom; paint from the bottom up.
        let background = canvasColor();
        for (const layer of layers.toReversed()) {
          background = over(layer, background);
        }
        const color = over({ ...ink, a: ink.a * inkFade }, background);
        const ratio = contrast(color, background);
        if (!worst || ratio < worst.ratio) {
          worst = { background, color, ratio };
        }
      }
      if (!worst) {
        skip("too many gradients to measure");
        continue;
      }

      const size = Number.parseFloat(style.fontSize);
      const weight = Number(style.fontWeight);
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      if (worst.ratio < required) {
        failures.push({
          background: hex(worst.background),
          color: hex(worst.color),
          element: label,
          ratio: Math.round(worst.ratio * 100) / 100,
          required,
          text,
        });
      }
    }
  } finally {
    hitEverything.remove();
  }
  return { failures, unmeasured };
}

const canvas = document.createElement("canvas");
canvas.width = 1;
canvas.height = 1;
const context = canvas.getContext("2d", { willReadFrequently: true });

/** A CSS color as straight-alpha sRGB, each channel 0 to 1. */
function readColor(css: string): Color {
  if (!context) {
    throw new Error("no 2d canvas to read colors with");
  }
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
  return { a: a / 255, b: b / 255, g: g / 255, r: r / 255 };
}

const COLOR =
  /(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch|color)\([^()]*\)|#[\da-f]{3,8}\b|\btransparent\b/gi;

/**
 * The ways an element's own fill can look under a point, top layer first,
 * each faded by its opacity: its color alone, or one of its gradient's stops
 * over it. `"picture"` for an image no color describes.
 */
function fillsOf(element: Element): Color[][] | "picture" {
  const style = getComputedStyle(element);
  const fade = fadeOf(element);
  const faded = (color: Color) => ({ ...color, a: color.a * fade });
  const fill = faded(readColor(style.backgroundColor));
  const image = style.backgroundImage;
  if (image === "none") {
    return [[fill]];
  }
  if (image.includes("url(")) {
    return "picture";
  }
  const stops = (image.match(COLOR) ?? []).map((stop) =>
    faded(readColor(stop)),
  );
  return stops.length > 0 ? stops.map((stop) => [stop, fill]) : [[fill]];
}

/** Every way of choosing one option per element, flattened, up to 64. */
function combinations(options: Color[][][]): Color[][] {
  let result: Color[][] = [[]];
  for (const choices of options) {
    result = result.flatMap((chosen) =>
      choices.map((layers) => [...chosen, ...layers]),
    );
    if (result.length > 64) {
      return [];
    }
  }
  return result;
}

/** The product of the `opacity` of an element and everything it is in. */
function fadeOf(element: Element) {
  let fade = 1;
  for (let at: Element | null = element; at; at = at.parentElement) {
    fade *= Number(getComputedStyle(at).opacity);
  }
  return fade;
}

/** Whether anything about an element drawn over the text is visible. */
function paints(element: Element) {
  const fills = fillsOf(element);
  return (
    fills === "picture" || fills.some((layers) => layers.some((c) => c.a > 0))
  );
}

/**
 * What the window shows where no element paints: the root's fill or, when it
 * has none, the body's, which CSS carries out to the whole canvas, past the
 * body's own box. Over white, as a window shows a transparent page.
 */
function canvasColor() {
  const white = { a: 1, b: 1, g: 1, r: 1 };
  const root = readColor(
    getComputedStyle(document.documentElement).backgroundColor,
  );
  return over(
    root.a > 0
      ? root
      : readColor(getComputedStyle(document.body).backgroundColor),
    white,
  );
}

/** Straight-alpha `top` over an opaque `bottom`. */
function over(top: Color, bottom: Color): Color {
  const rest = 1 - top.a;
  return {
    a: 1,
    b: top.b * top.a + bottom.b * rest,
    g: top.g * top.a + bottom.g * rest,
    r: top.r * top.a + bottom.r * rest,
  };
}

function contrast(one: Color, other: Color) {
  const [light = 0, dark = 0] = [luminance(one), luminance(other)].toSorted(
    (x, y) => y - x,
  );
  return (light + 0.05) / (dark + 0.05);
}

function luminance({ b, g, r }: Color) {
  const linear = (channel: number) =>
    channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function hex({ b, g, r }: Color) {
  return `#${[r, g, b]
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * The middle of the text's first line, scrolled into the viewport, or nothing
 * for text a person can't see or isn't asked to read.
 */
function pointOn(node: Text, element: Element) {
  if (element.closest(":disabled, [aria-disabled='true']")) {
    return;
  }
  if (getComputedStyle(element).visibility !== "visible") {
    return;
  }
  for (let at: Element | null = element; at; at = at.parentElement) {
    const box = at.getBoundingClientRect();
    // `sr-only`, or a box collapsed to nothing.
    if (
      (box.width <= 1 || box.height <= 1) &&
      getComputedStyle(at).overflow !== "visible"
    ) {
      return;
    }
  }
  const range = document.createRange();
  range.selectNodeContents(node);
  const line = () =>
    [...range.getClientRects()].find(
      (rect) => rect.width > 0 && rect.height > 0,
    );
  let rect = line();
  if (!rect) {
    return;
  }
  const inView = (r: DOMRect) =>
    r.top >= 0 &&
    r.left >= 0 &&
    r.bottom <= window.innerHeight &&
    r.right <= window.innerWidth;
  if (!inView(rect)) {
    element.scrollIntoView({ block: "center", inline: "center" });
    rect = line();
    if (!rect) {
      return;
    }
  }
  return {
    x: Math.min(rect.left + rect.width / 2, window.innerWidth - 1),
    y: Math.min(rect.top + rect.height / 2, window.innerHeight - 1),
  };
}

/** `tag.class.class.class`, enough to find the element in a trace. */
function labelOf(element: Element) {
  const classes = [...element.classList].slice(0, 3).join(".");
  return classes ? `${element.localName}.${classes}` : element.localName;
}
