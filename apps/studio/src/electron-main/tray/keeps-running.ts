import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getWorkspaceFeatures } from "@/electron-main/stores/workspace/preferences";

import { wasOpenedAtLogin } from "./login-item";

/**
 * Whether the app may run behind its menu bar or tray icon and open at
 * login: both come with the Scheduled Chats feature, whose runs need the app
 * running, and with it off the app has no icon and quits as it closes.
 */
export function mayRunInBackground(): boolean {
  return getWorkspaceFeatures().scheduled_chats;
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
