import { type BrowserWindow, dialog, type MessageBoxOptions } from "electron";

/**
 * A loss this soon after the last reload is the page failing as it loads,
 * which reloading again would only repeat.
 */
export const REPEATED_LOSS_MS = 30_000;

/**
 * How long a renderer's clean exit has to turn out to be its window closing
 * or the window moving to a new renderer before it counts as a loss.
 */
const CLEAN_EXIT_SETTLE_MS = 1000;

/** Asks before reloading a window whose renderer went again; true reloads. */
export async function askToReload(window: BrowserWindow) {
  const { response } = await dialog.showMessageBox(window, {
    buttons: ["Reload", "Close window"],
    cancelId: 1,
    defaultId: 0,
    message: "This window crashed",
    noLink: true,
  } satisfies MessageBoxOptions);
  return response === 0;
}

type LostWindow = {
  destroy: () => void;
  isDestroyed: () => boolean;
  webContents: { getOSProcessId: () => number; reload: () => void };
};

/**
 * Brings an app window back when its renderer goes for any reason but a
 * close: a crash, macOS reclaiming memory, another process killing it, or
 * Chromium ending it cleanly while the window stays open (it does so to a
 * window renderer reloaded many times in a row). Main
 * and everything the window keeps on disk are intact, and its pages went
 * with the renderer, so a reload draws it as it was left, where otherwise it
 * stays an empty frame. A second loss within `REPEATED_LOSS_MS` of a reload
 * goes through `ask` first (`askToReload`), so a page that fails as it loads
 * is not reloaded in a loop.
 */
export function createRendererLossRecovery<Window extends LostWindow>({
  ask,
  leaving = () => false,
  now = Date.now,
  wait = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
}: {
  /** Resolves true to reload, false to close the window. */
  ask: (window: Window) => Promise<boolean>;
  /** Whether the app is quitting, when a clean exit has settled. */
  leaving?: () => boolean;
  now?: () => number;
  wait?: (ms: number) => Promise<unknown>;
}) {
  let reloadedAt = Number.NEGATIVE_INFINITY;
  /** Resolves true when it reloaded the window. */
  return async (window: Window, reason: string) => {
    if (window.isDestroyed()) {
      return false;
    }
    if (reason === "clean-exit") {
      await wait(CLEAN_EXIT_SETTLE_MS);
      if (
        window.isDestroyed() ||
        leaving() ||
        window.webContents.getOSProcessId() !== 0
      ) {
        return false;
      }
    }
    const repeated = now() - reloadedAt < REPEATED_LOSS_MS;
    const reload = !repeated || (await ask(window));
    if (window.isDestroyed()) {
      return false;
    }
    if (!reload) {
      window.destroy();
      return false;
    }
    reloadedAt = now();
    window.webContents.reload();
    return true;
  };
}
