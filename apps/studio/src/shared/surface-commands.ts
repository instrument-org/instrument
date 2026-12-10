import { type WindowShortcutId } from "@/shared/window-shortcuts";

/**
 * The window's commands that act on the thing in front of you, which a
 * surface on screen answers (`commandTarget` in the renderer). The window
 * tells main which of them something on the side with the keyboard answers,
 * and the menu grays the rest.
 */
export const SURFACE_COMMANDS = [
  "bookmarkTab",
  "chooseModel",
  "dictate",
  "editPage",
  "fileInfo",
  "findAgain",
  "findInPage",
  "printPage",
  "reloadPage",
  "savePage",
  "zoom",
] as const;

export type SurfaceCommand = (typeof SURFACE_COMMANDS)[number];

/**
 * The surface command each menu item needs answered to be enabled. Zoom is
 * left out: where nothing zooms, the app does.
 */
export const MENU_ITEM_NEEDS: Partial<
  Record<WindowShortcutId, SurfaceCommand>
> = {
  bookmarkTab: "bookmarkTab",
  chooseModel: "chooseModel",
  dictate: "dictate",
  editPage: "editPage",
  fileInfo: "fileInfo",
  findInPage: "findInPage",
  findNext: "findAgain",
  findPrevious: "findAgain",
  printPage: "printPage",
  reloadPage: "reloadPage",
  savePage: "savePage",
  viewSource: "savePage",
};
