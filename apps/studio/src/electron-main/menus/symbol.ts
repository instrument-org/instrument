import { nativeImage } from "electron";

const symbols = new Map<string, Electron.NativeImage>();

/**
 * An SF Symbol beside a menu row, by its name in the SF Symbols app. macOS
 * draws one beside the rows of its own roles (Close Window, Copy, Minimize),
 * so a row of ours without one stands out among them; other systems draw
 * none beside theirs, so there it is left out.
 *
 * Each name's image is made once and shared by every menu built after:
 * making one costs about half a millisecond of the main thread, and the
 * application menu, rebuilt on every window focus, asks for some seventy.
 */
export function menuSymbol(name: string): { icon?: Electron.NativeImage } {
  if (process.platform !== "darwin") {
    return {};
  }
  let icon = symbols.get(name);
  if (!icon) {
    icon = nativeImage.createMenuSymbol(name);
    symbols.set(name, icon);
  }
  return { icon };
}
