import {
  MENU_ITEM_NEEDS,
  type SurfaceCommand,
} from "@/shared/surface-commands";
import { type WindowShortcutId } from "@/shared/window-shortcuts";
import { type BrowserWindow } from "electron";

/**
 * What each app window last said something on the side with the keyboard
 * answers (`window.noteCommandsAnswered`), by its web contents. A window
 * that has said nothing yet has every item enabled.
 */
const answeredBy = new Map<number, ReadonlySet<SurfaceCommand>>();
const listeners = new Set<(webContentsId: number) => void>();

/** Notes what a window's marked side answers; tells the menu when that changed. */
export function noteCommandsAnswered(
  webContentsId: number,
  answered: readonly SurfaceCommand[],
) {
  const was = answeredBy.get(webContentsId);
  const now = new Set(answered);
  if (
    was &&
    was.size === now.size &&
    [...now].every((command) => was.has(command))
  ) {
    return;
  }
  answeredBy.set(webContentsId, now);
  for (const listener of listeners) {
    listener(webContentsId);
  }
}

/** Forgets a window that has gone. */
export function forgetCommandsAnswered(webContentsId: number) {
  answeredBy.delete(webContentsId);
}

/** Calls `listener` with a window's web contents whenever what it answers changes. */
export function onCommandsAnswered(
  listener: (webContentsId: number) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether a window's menu item has something to act on; true for an item
 * that needs nothing in particular, and with no window.
 */
export function isMenuItemAnswered(
  window:
    | (Pick<BrowserWindow, "isDestroyed"> & { webContents: { id: number } })
    | null,
  id: WindowShortcutId | undefined,
): boolean {
  const needs = id === undefined ? undefined : MENU_ITEM_NEEDS[id];
  if (needs === undefined || window === null || window.isDestroyed()) {
    return true;
  }
  return answeredBy.get(window.webContents.id)?.has(needs) ?? true;
}
