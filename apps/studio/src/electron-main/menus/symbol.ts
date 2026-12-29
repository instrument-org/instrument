import { nativeImage } from "electron";

const symbols = new Map<string, Electron.NativeImage>();

/** Whether rows get their symbols yet (`drawMenuSymbols`). */
let isDrawing = false;

/**
 * An SF Symbol beside a menu row, by its name in the SF Symbols app. macOS
 * draws one beside the rows of its own roles (Close Window, Copy, Minimize),
 * so a row of ours without one stands out among them; other systems draw
 * none beside theirs, so there it is left out.
 *
 * Each name's image is made once and shared by every menu built after:
 * making one costs about half a millisecond of the main thread, and the
 * application menu, rebuilt on every window focus, asks for some seventy.
 * The launch makes them all once its first window shows the chat list
 * (`createApplicationMenu`), and a menu built before then has none.
 */
export function menuSymbol(name: string): { icon?: Electron.NativeImage } {
  if (process.platform !== "darwin" || !isDrawing) {
    return {};
  }
  let icon = symbols.get(name);
  if (!icon) {
    icon = nativeImage.createMenuSymbol(name);
    symbols.set(name, icon);
  }
  return { icon };
}

/** Gives the rows of every menu built after this their symbols. */
export function drawMenuSymbols(): void {
  isDrawing = true;
}
