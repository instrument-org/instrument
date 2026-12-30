import { type MenuBarRow } from "@/shared/menu-bar";
import { hostOfGuest } from "@/electron-main/browser-view/guest-registry";
import { commandWindow } from "@/electron-main/windows/window-command";
import {
  app,
  type BrowserWindow,
  type Input,
  Menu,
  type MenuItem,
  webContents,
} from "electron";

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
    focused && hostOfGuest(focused) === window.webContents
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

/** The web contents whose last key down was Alt alone, which opens the bar when it comes back up with no key between. */
const altDown = new Set<number>();
/** Whether a window losing focus forgets those yet: Alt+Tab away leaves an Alt down that never comes back up here. */
let forgetsOnBlur = false;

/**
 * Alt in a window drawing its own menu bar, as Windows and Linux apps take
 * it: Alt pressed and let go alone opens the first menu or closes the one
 * open, and Alt with a menu's access key (F for File) opens that menu. Heard
 * from the window's own web contents and from a page's, `contentsId`. True
 * where the key opened a menu, for the caller to keep from the page.
 */
export function pressMenuBarKey(
  window: BrowserWindow,
  contentsId: number,
  input: Input,
) {
  const alone = !input.control && !input.meta && !input.shift;
  if (input.key === "Alt") {
    if (input.type === "keyDown" && alone && !input.isAutoRepeat) {
      if (!forgetsOnBlur) {
        forgetsOnBlur = true;
        app.on("browser-window-blur", () => {
          altDown.clear();
        });
      }
      altDown.add(contentsId);
    } else if (input.type === "keyUp" && altDown.delete(contentsId)) {
      if (drawsMenuBar(window.webContents.id)) {
        commandWindow(window, { toggle: true, type: "openMenuBar" });
      }
    }
    return false;
  }
  if (input.type !== "keyDown") {
    return false;
  }
  altDown.delete(contentsId);
  if (!input.alt || !alone || !drawsMenuBar(window.webContents.id)) {
    return false;
  }
  const key = input.key.toLowerCase();
  const menu = Menu.getApplicationMenu()?.items.find(
    (item) => item.visible && accessKeyOf(item.label) === key,
  );
  if (!menu) {
    return false;
  }
  commandWindow(window, { menu: menu.commandId, type: "openMenuBar" });
  return true;
}

/** A menu label's access key, the letter after its `&`, lowercased. */
function accessKeyOf(label: string) {
  return /&(.)/.exec(label)?.[1]?.toLowerCase();
}
