import { type BrowserWindow, type MenuItem, type WebContents } from "electron";

/**
 * The rows that name a role alone (the Edit menu's, and the window's own),
 * which the system runs only for a menu it draws itself on the key window:
 * neither a window held off screen nor the menu bar a window draws is one.
 */
const ROLE_RUNS: Record<
  string,
  (contents: WebContents, window: BrowserWindow) => void
> = {
  close: (_contents, window) => {
    window.close();
  },
  copy: (contents) => {
    contents.copy();
  },
  cut: (contents) => {
    contents.cut();
  },
  delete: (contents) => {
    contents.delete();
  },
  minimize: (_contents, window) => {
    window.minimize();
  },
  paste: (contents) => {
    contents.paste();
  },
  pasteandmatchstyle: (contents) => {
    contents.pasteAndMatchStyle();
  },
  redo: (contents) => {
    contents.redo();
  },
  selectall: (contents) => {
    contents.selectAll();
  },
  togglefullscreen: (_contents, window) => {
    window.setFullScreen(!window.isFullScreen());
  },
  undo: (contents) => {
    contents.undo();
  },
  zoom: (_contents, window) => {
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
  },
};

/** The window a row is being run for, while its click runs. */
let pressedIn: BrowserWindow | undefined;

/**
 * The window a row of the menu is being run for, while it runs: what a
 * window held off screen answers for the focused one, as a script's press
 * in its menu bar is for that window though no window off screen has focus.
 */
export function windowPressedIn() {
  return pressedIn;
}

/**
 * Runs a row of the window's menu as the system would on a press: its role
 * on the page given, else its click, a checkbox toggled first.
 */
export function runMenuItem(
  item: MenuItem,
  window: BrowserWindow,
  contents: WebContents = window.webContents,
) {
  const role = ROLE_RUNS[item.role?.toLowerCase() ?? ""];
  if (role) {
    role(contents, window);
    return;
  }
  pressedIn = window;
  try {
    // Electron toggles a checkbox ahead of its click, as the system does.
    if (item.type === "checkbox") {
      item.checked = !item.checked;
    }
    // oxlint-disable-next-line typescript/no-unsafe-call -- Electron types a menu item's click as Function
    item.click(undefined, window, contents);
  } finally {
    pressedIn = undefined;
  }
}
