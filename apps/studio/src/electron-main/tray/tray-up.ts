import { app } from "electron";

/**
 * Whether the menu bar icon (the tray icon off the Mac) is up, apart from
 * the icon itself so the quit rules and the app menu can read it without
 * reaching the windows the icon brings back. `startTray` sets it.
 */
let up = false;

/** Records whether the icon is up. */
export function setTrayUp(isUp: boolean) {
  up = isUp;
}

/**
 * Whether the icon is up to bring a window back: the setting on and a
 * workspace started. Never during setup's first step, before one has.
 */
export function isTrayUp(): boolean {
  return up;
}

let quitFromMenu = () => {
  app.quit();
};

/**
 * What the app menu's Quit does on a Mac: a quit until the icon starts,
 * which sets its own (`setAppMenuQuit`) that leaves the app running behind
 * the icon while it is up.
 */
export function quitFromAppMenu() {
  quitFromMenu();
}

/** Sets what the app menu's Quit does on a Mac. */
export function setAppMenuQuit(quit: () => void) {
  quitFromMenu = quit;
}
