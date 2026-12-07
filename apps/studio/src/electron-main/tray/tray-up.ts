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

let countIconQuitStops: (() => number) | undefined;

/**
 * How many scheduled chats the quit being asked about stops, which only the
 * icon's Quit counts: with the icon up it is the one quit that stops them,
 * and the quit of a restart or an update brings them straight back.
 */
export function scheduledChatsQuitStops(): number {
  return countIconQuitStops?.() ?? 0;
}

/** Sets how the icon's Quit counts the scheduled chats it stops, while it asks. */
export function setIconQuitStops(count: (() => number) | undefined) {
  countIconQuitStops = count;
}
