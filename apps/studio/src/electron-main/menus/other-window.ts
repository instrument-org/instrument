import { isDeveloperMode } from "@/electron-main/stores/workspace/preferences";
import { sendAppCommand } from "@/electron-main/app-command";
import { type AppCommand } from "@/shared/app-command";
import { resolveAccelerator } from "@/shared/shortcuts";
import { WINDOW_MENU_SHORTCUTS } from "@/shared/window-shortcuts";
import { type MenuItemConstructorOptions } from "electron";

import {
  createDevToolsMenu,
  createEditMenu,
  createHelpMenu,
  createWindowMenu,
  withAppMenu,
} from "./utils";
import { menuSymbol } from "./symbol";

export function createOtherWindowMenu({
  skipSetup,
}: {
  /** Asks to skip setup, while there is one to skip. */
  skipSetup?: () => void;
} = {}): MenuItemConstructorOptions[] {
  const fileMenu: MenuItemConstructorOptions = {
    label: "File",
    submenu: [
      {
        accelerator: "CmdOrCtrl+W",
        label: "Close Window",
        role: "close" as const,
      },
    ],
  };

  return withAppMenu([
    fileMenu,
    createEditMenu(),
    createOtherWindowViewMenu(),
    ...createWindowMenu(),
    createHelpMenu({ skipSetup }),
    ...(isDeveloperMode() ? createDevToolsMenu() : []),
  ]);
}

/**
 * The View menu of a window that is not the main one: reload and
 * the app's own zoom. `zoom` is where a zoom chord goes: by default to the
 * app's own zoom in every window, which the app window replaces with its
 * window command, since there a chord can mean the page holding the keyboard
 * instead (page-chords.ts).
 */
export function createOtherWindowViewMenu({
  zoom = (type) => {
    sendAppCommand({ type });
  },
}: {
  zoom?: (type: AppCommand["type"]) => void;
} = {}): MenuItemConstructorOptions {
  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    role: "viewMenu" as const,
    submenu: [
      { role: "reload" as const },
      { role: "forceReload" as const },
      { type: "separator" as const },
      // Not the menu's own zoom roles, which zoom the page in front alone:
      // these step the app's kept zoom, which every window follows
      // (`app-zoom.ts`) and the pages open in them do not.
      {
        ...WINDOW_MENU_SHORTCUTS.actualSize,
        ...menuSymbol("1.magnifyingglass"),
        click: () => {
          zoom("zoomReset");
        },
      },
      {
        accelerator: resolveAccelerator(
          WINDOW_MENU_SHORTCUTS.zoomIn.accelerator,
          { isMac: process.platform === "darwin" },
        ),
        click: () => {
          zoom("zoomIn");
        },
        label: WINDOW_MENU_SHORTCUTS.zoomIn.label,
        ...menuSymbol("plus.magnifyingglass"),
      },
      {
        // The other way to the same key: ⌘= on a Mac, the key pressed without
        // Shift, where the row above shows ⌘+; and off the Mac, where the row
        // above is Ctrl+=, Ctrl and the plus sign, which takes Shift to type.
        accelerator:
          process.platform === "darwin" ? "CmdOrCtrl+=" : "CmdOrCtrl+Plus",
        click: () => {
          zoom("zoomIn");
        },
        label: "Zoom In",
        visible: false,
      },
      {
        // Numpad "+" is a distinct key from the main-row "+", so bind it
        // explicitly; hidden so it doesn't add a second Zoom In menu row.
        accelerator: "CmdOrCtrl+numadd",
        click: () => {
          zoom("zoomIn");
        },
        label: "Zoom In",
        visible: false,
      },
      {
        ...WINDOW_MENU_SHORTCUTS.zoomOut,
        ...menuSymbol("minus.magnifyingglass"),
        click: () => {
          zoom("zoomOut");
        },
      },
      {
        // Numpad "-" duplicate of Zoom Out, hidden like the numpad "+" above.
        accelerator: "CmdOrCtrl+numsub",
        click: () => {
          zoom("zoomOut");
        },
        label: "Zoom Out",
        visible: false,
      },
      { type: "separator" as const },
      {
        accelerator: resolveAccelerator(
          WINDOW_MENU_SHORTCUTS.toggleFullScreen.accelerator,
          { isMac: process.platform === "darwin" },
        ),
        role: "togglefullscreen" as const,
      },
    ],
  };

  return viewMenu;
}
