import { type ChatNeed } from "@/shared/chat-need";
import { type NativeImage, nativeImage } from "electron";

/** The dot's diameter and its image's side, in points: the sidebar's dot, with a little room. */
const DOT = 7;
const SIDE = 8;

/** Made at each scale a screen may have, so an edge is never resampled. */
const SCALES = [1, 1.25, 1.5, 2, 3];

/** The app's `--warning-500`, `--destructive` and unread dot colors (`globals.css`), in light and in dark. */
const COLORS: Record<ChatNeed, { dark: string; light: string }> = {
  asking: { dark: "#f79009", light: "#f79009" },
  stopped: { dark: "#ef6b82", light: "#b4324f" },
  unread: { dark: "#338c81", light: "#0e7869" },
};

const made = new Map<string, NativeImage>();

/** A dot's pixels at a scale, as Electron takes a bitmap: blue, green, red, alpha, each color times its alpha. */
export function dotPixels(color: string | undefined, scale: number): Buffer {
  const side = Math.round(SIDE * scale);
  const pixels = Buffer.alloc(side * side * 4);
  if (color === undefined) {
    return pixels;
  }
  const channels = [5, 3, 1].map((at) =>
    Number.parseInt(color.slice(at, at + 2), 16),
  );
  const middle = side / 2;
  const radius = (DOT * scale) / 2;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const reach = Math.hypot(x + 0.5 - middle, y + 0.5 - middle);
      const alpha = Math.min(Math.max(radius - reach + 0.5, 0), 1);
      const at = (y * side + x) * 4;
      for (const [index, channel] of channels.entries()) {
        pixels[at + index] = Math.round(channel * alpha);
      }
      pixels[at + 3] = Math.round(255 * alpha);
    }
  }
  return pixels;
}

/**
 * The image beside a menu's row for what a chat has for the person, or a
 * clear one of the same size, which keeps a row with no dot in line with the
 * rows that have one.
 */
export function menuDot(
  need: ChatNeed | undefined,
  isDark: boolean,
): NativeImage {
  const color = need && COLORS[need][isDark ? "dark" : "light"];
  const key = color ?? "clear";
  let image = made.get(key);
  if (!image) {
    image = nativeImage.createEmpty();
    for (const scaleFactor of SCALES) {
      const side = Math.round(SIDE * scaleFactor);
      image.addRepresentation({
        buffer: dotPixels(color, scaleFactor),
        height: side,
        scaleFactor,
        width: side,
      });
    }
    made.set(key, image);
  }
  return image;
}
