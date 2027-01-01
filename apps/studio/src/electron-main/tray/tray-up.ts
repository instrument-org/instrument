import { app } from "electron";

/**
 * Whether the menu bar icon (the tray icon off the Mac) is up, apart from
 * the icon itself so the quit rules and the app menu can read it without
 * reaching the windows the icon brings back. `startTray` sets it.
 */
let up = false;

/**
 * Whether the desktop had a host to show the icon at the last ask: always
 * off Linux, and on Linux what `watchTrayHost` last found.
 */
let hostShowing = true;

/** Whether no chat can run until the app restarts (`workspaceProcessStoppedAt`). */
let chatsStopped = false;

let checkHost: (() => Promise<boolean>) | undefined;

/** Records whether the icon is up. */
export function setTrayUp(isUp: boolean) {
  up = isUp;
}

/** Records whether the desktop has a host to show the icon in. */
export function setTrayHostShowing(showing: boolean) {
  hostShowing = showing;
}

/** Records whether chats have stopped until the app restarts. */
export function setChatsStopped(stopped: boolean) {
  chatsStopped = stopped;
}

/** Sets how the desktop is asked again for a tray host; none off Linux. */
export function setTrayHostCheck(check: (() => Promise<boolean>) | undefined) {
  checkHost = check;
}

/**
 * Asks the desktop again whether it has a tray host, as the last window
 * closes, so the close quits where nothing would show the icon. Undefined
 * where there is nothing to ask: off Linux, or with the icon off.
 */
export function checkTrayHost(): Promise<boolean> | undefined {
  return up ? checkHost?.() : undefined;
}

/**
 * Whether the icon is up to bring a window back: the setting on, a
 * workspace started and, on Linux, a tray host to show it. Never during
 * setup's first step, before a workspace has started.
 */
export function isTrayUp(): boolean {
  return up && hostShowing;
}

/**
 * Whether the app is worth leaving running with no window: the icon is up to
 * bring one back, and chats can still run behind it. Once they can't until a
 * restart, a quit or the last window closing really quits, so opening the app
 * again is that restart.
 */
export function isWorkingBehindIcon(): boolean {
  return isTrayUp() && !chatsStopped;
}

let quitFromMenu = () => {
  app.quit();
};

/**
 * What the app menu's Quit and its shortcut do (File › Exit on Windows,
 * Quit on Linux): a plain quit until the workspace starts, which nothing
 * runs without, and then the one `startTray` sets (`setAppMenuQuit`), which
 * asks first and on a Mac leaves the app running behind the icon while
 * chats can run there.
 */
export function quitFromAppMenu() {
  quitFromMenu();
}

/** Sets what the app menu's Quit does. */
export function setAppMenuQuit(quit: () => void) {
  quitFromMenu = quit;
}
