import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  onHasScheduledChatsChange,
  readHasScheduledChats,
  writeHasScheduledChats,
} from "@/electron-main/stores/workspace/state";

import { opensAtLogin, setOpensAtLogin, wasOpenedAtLogin } from "./login-item";

const log = createScopedLogger("tray");

/**
 * Whether the app may run behind its menu bar or tray icon and open at
 * login: only while this computer has a scheduled chat to run, paused ones
 * included, or a scheduled run waits to start or is under way, since runs
 * need the app running. As its chats were last read
 * (`noteScheduledChats`), so a launch knows before it reads them.
 */
export function mayRunInBackground(): boolean {
  return readHasScheduledChats();
}

/** Whether the app keeps running behind its icon once its windows are gone. */
export function keepsRunning(): boolean {
  return mayRunInBackground() && getMachinePreferences().get("keepRunning");
}

/**
 * Whether this launch puts its windows up out of sight, as one the system
 * made at login does. Read only with a workspace placed. The system is asked
 * last, since a Mac holds the main thread until it answers.
 */
export function waitsFromLogin(): boolean {
  return mayRunInBackground() && wasOpenedAtLogin();
}

/**
 * Notes whether this computer has a scheduled chat to run or a scheduled run
 * waiting or under way, as its chats are read.
 * As the last one goes, the app stops opening at login, which is for them,
 * and opens at login again as one comes back, unless the person set Open at
 * login since (`chooseOpenAtLogin`).
 */
export function noteScheduledChats(has: boolean): void {
  const preferences = getMachinePreferences();
  if (!has && mayRunInBackground() && opensAtLogin()) {
    preferences.set("openAtLoginStopped", true);
    setOpensAtLogin(false).catch((error: unknown) => {
      log.warn("Could not stop opening at login", error);
    });
  } else if (has && preferences.get("openAtLoginStopped")) {
    preferences.set("openAtLoginStopped", false);
    setOpensAtLogin(true).catch((error: unknown) => {
      log.warn("Could not open at login again", error);
    });
  }
  writeHasScheduledChats(has);
}

/** Has the system open the app at login, or stop doing so, as the person chose. */
export async function chooseOpenAtLogin(open: boolean): Promise<void> {
  getMachinePreferences().set("openAtLoginStopped", false);
  await setOpensAtLogin(open);
}

/** Calls `listener` each time the app comes to run in the background or stops. */
export function onMayRunInBackgroundChange(listener: () => void): void {
  onHasScheduledChatsChange(listener);
}
