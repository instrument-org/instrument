import { type BrowserWindow, dialog, type MessageBoxOptions } from "electron";

/**
 * A loss this soon after the last reload is the page failing as it loads,
 * which reloading again would only repeat.
 */
export const REPEATED_LOSS_MS = 30_000;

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
  webContents: { reload: () => void };
};

/**
 * Brings an app window back when its renderer goes for any reason but a
 * close: a crash, macOS reclaiming memory, another process killing it. Main
 * and everything the window keeps on disk are intact, and its pages went
 * with the renderer, so a reload draws it as it was left, where otherwise it
 * stays an empty frame. A second loss within `REPEATED_LOSS_MS` of a reload
 * goes through `ask` first (`askToReload`), so a page that fails as it loads
 * is not reloaded in a loop.
 */
export function createRendererLossRecovery<Window extends LostWindow>({
  ask,
  now = Date.now,
}: {
  /** Resolves true to reload, false to close the window. */
  ask: (window: Window) => Promise<boolean>;
  now?: () => number;
}) {
  let reloadedAt = Number.NEGATIVE_INFINITY;
  return async (window: Window, reason: string) => {
    if (reason === "clean-exit" || window.isDestroyed()) {
      return;
    }
    const repeated = now() - reloadedAt < REPEATED_LOSS_MS;
    const reload = !repeated || (await ask(window));
    if (window.isDestroyed()) {
      return;
    }
    if (!reload) {
      window.destroy();
      return;
    }
    reloadedAt = now();
    window.webContents.reload();
  };
}
