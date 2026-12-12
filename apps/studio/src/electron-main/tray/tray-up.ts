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

let checkHost: (() => Promise<boolean>) | undefined;

/** Records whether the icon is up. */
export function setTrayUp(isUp: boolean) {
  up = isUp;
}

/** Records whether the desktop has a host to show the icon in. */
export function setTrayHostShowing(showing: boolean) {
  hostShowing = showing;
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
