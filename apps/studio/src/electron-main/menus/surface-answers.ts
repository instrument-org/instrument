import {
  type ClosedMenuEntry,
  type MenuActionId,
  type OfferedMenuAction,
} from "@/shared/menu-actions";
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

/** What each app window last said it offers of the menu's actions (`MENU_ACTIONS`), by its web contents. */
const offeredBy = new Map<number, ReadonlyMap<MenuActionId, string>>();
/** What each app window last listed as closed lately, for History's Recently Closed. */
const closedBy = new Map<number, readonly ClosedMenuEntry[]>();

/** Notes the actions a window offers and their names, and what it closed lately; tells the menu when either changed. */
export function noteMenuActions(
  webContentsId: number,
  {
    closed,
    offered,
  }: {
    closed: readonly ClosedMenuEntry[];
    offered: readonly OfferedMenuAction[];
  },
) {
  const was = offeredBy.get(webContentsId);
  const now = new Map(offered.map(({ id, label }) => [id, label]));
  const wasClosed = closedBy.get(webContentsId);
  if (
    was &&
    was.size === now.size &&
    [...now].every(([id, label]) => was.get(id) === label) &&
    wasClosed?.length === closed.length &&
    closed.every(
      (each, index) =>
        wasClosed[index]?.id === each.id &&
        wasClosed[index]?.label === each.label,
    )
  ) {
    return;
  }
  offeredBy.set(webContentsId, now);
  closedBy.set(webContentsId, closed);
  for (const listener of listeners) {
    listener(webContentsId);
  }
}

/** What a window closed lately, newest first; none for no window. */
export function recentlyClosedOf(
  window:
    | (Pick<BrowserWindow, "isDestroyed"> & { webContents: { id: number } })
    | null,
): readonly ClosedMenuEntry[] {
  return window === null || window.isDestroyed()
    ? []
    : (closedBy.get(window.webContents.id) ?? []);
}

/** The menu's actions a window offers now, by id, with their names; none for no window. */
export function menuActionsOf(
  window:
    | (Pick<BrowserWindow, "isDestroyed"> & { webContents: { id: number } })
    | null,
): ReadonlyMap<MenuActionId, string> {
  return window === null || window.isDestroyed()
    ? new Map()
    : (offeredBy.get(window.webContents.id) ?? new Map());
}

/** Forgets a window that has gone. */
export function forgetCommandsAnswered(webContentsId: number) {
  answeredBy.delete(webContentsId);
  offeredBy.delete(webContentsId);
  closedBy.delete(webContentsId);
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
