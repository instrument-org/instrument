import { isColorNotation, type Rgba, rgbaOfSerialized } from "./css-color";

let context: OffscreenCanvasRenderingContext2D | null | undefined;

const canvasContext = () => {
  context ??= new OffscreenCanvas(1, 1).getContext("2d", {
    willReadFrequently: true,
  });
  return context;
};

const read = (css: string): Rgba | undefined => {
  if (
    !isColorNotation(css) ||
    typeof OffscreenCanvas === "undefined" ||
    !CSS.supports("color", css)
  ) {
    return undefined;
  }
  const ctx = canvasContext();
  if (!ctx) {
    return undefined;
  }
  // The canvas reads the color with the browser's own parser. It hands an
  // sRGB color back as hex or rgba() exactly; any other notation is drawn
  // and its pixel read, which rounds a see-through color's channels.
  ctx.fillStyle = "#000";
  ctx.fillStyle = css;
  const serialized = rgbaOfSerialized(String(ctx.fillStyle));
  if (serialized) {
    return serialized;
  }
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, alpha = 255] = ctx.getImageData(0, 0, 1, 1).data;
  return { alpha: alpha / 255, b, g, r };
};

const cache = new Map<string, Rgba | undefined>();

/**
 * The sRGB color a reply's text names, read by the browser's CSS parser, or
 * undefined when it is not written as a color (`isColorNotation`) or the
 * browser does not read it as one. A color outside sRGB comes back clipped
 * to it; the swatch itself paints the text as written.
 */
export function readColor(text: string): Rgba | undefined {
  const css = text.trim();
  if (!cache.has(css)) {
    cache.set(css, read(css));
  }
  return cache.get(css);
}
