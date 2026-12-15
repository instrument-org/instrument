import { type MenuBarRow } from "@/shared/menu-bar";
import { type BrowserWindow, Menu, type MenuItem, webContents } from "electron";

import { runMenuItem } from "./run-menu-item";

/**
 * The window's menu as rows for the menu bar a window draws for itself: the
 * rows that show, with no separator at either end or two in a row, which
 * the system drops from a menu it draws as well.
 */
export function menuBarRowsOf(menu: Menu | null | undefined): MenuBarRow[] {
  const rows: MenuBarRow[] = [];
  for (const item of menu?.items ?? []) {
    if (!item.visible) {
      continue;
    }
    if (item.type === "separator") {
      if (rows.length > 0 && rows.at(-1)?.type !== "separator") {
        rows.push({ type: "separator" });
      }
      continue;
    }
    rows.push({
      enabled: item.enabled,
      id: item.commandId,
      label: item.label,
      ...(typeof item.accelerator === "string" && {
        accelerator: item.accelerator,
      }),
      ...((item.type === "checkbox" || item.type === "radio") && {
        checked: item.checked,
      }),
      ...(item.submenu && { submenu: menuBarRowsOf(item.submenu) }),
      type:
        item.type === "checkbox" || item.type === "radio"
          ? item.type
          : item.submenu
            ? "submenu"
            : "normal",
    });
  }
  if (rows.at(-1)?.type === "separator") {
    rows.pop();
  }
  return rows;
}

/**
 * Runs the row of the application menu with this command id for a press in
 * the menu bar `window` draws, as a press in the system's menu would: on the
 * page in it that has the keyboard for an editing row. False where the menu
 * has no such row enabled, as when it was built again between the drawing
 * and the press.
 */
export function pressMenuBarRow(id: number, window: BrowserWindow) {
  const item = itemWithId(Menu.getApplicationMenu(), id);
  if (!item?.enabled) {
    return false;
  }
  const focused = webContents.getFocusedWebContents();
  const contents =
    focused &&
    (focused === window.webContents ||
      focused.hostWebContents === window.webContents)
      ? focused
      : window.webContents;
  runMenuItem(item, window, contents);
  return true;
}

function itemWithId(
  menu: Menu | null | undefined,
  id: number,
): MenuItem | undefined {
  for (const item of menu?.items ?? []) {
    if (item.commandId === id) {
      return item;
    }
    const inside = itemWithId(item.submenu, id);
    if (inside) {
      return inside;
    }
  }
  return undefined;
}

/** The windows drawing a menu bar of their own now, by web contents, which F10 and Alt open in place of the system's. */
const drawing = new Set<number>();

/** Notes a window drawing its own menu bar until the returned function is called. */
export function noteDrawsMenuBar(webContentsId: number) {
  drawing.add(webContentsId);
  return () => {
    drawing.delete(webContentsId);
  };
}

export function drawsMenuBar(webContentsId: number) {
  return drawing.has(webContentsId);
}
