import { scriptedApps } from "../mac-apps/bundled-apps";
import { type MacApp } from "./apps";

/**
 * The apps the app reaches through a permission macOS keeps: Calendar,
 * Reminders, Contacts, Photos and Music by their data's privacy settings (the helper), and
 * Mail and Notes by controlling them (the app's scripts), as the Mac's
 * settings are through System Events and Finder, and a Mac app the built-in
 * directory has scripts for is (`reachedByPermission`).
 * Messages and Voice Memos aren't among them: what they keep is read from
 * their folders, which macOS guards as folders, and Messages is controlled
 * only to send (`MacAppTool.automation`). Asking macOS about any other app
 * would raise a prompt nothing needs.
 */
const MACOS_PERMISSION_APPS: ReadonlySet<string> = new Set([
  "com.apple.AddressBook",
  "com.apple.Music",
  "com.apple.Notes",
  "com.apple.Photos",
  "com.apple.finder",
  "com.apple.iCal",
  "com.apple.mail",
  "com.apple.reminders",
  "com.apple.systemevents",
]);

/**
 * Whether the app reaches `app` through a permission macOS keeps, which
 * connecting it has macOS ask about.
 */
export function reachedByPermission(app: MacApp): boolean {
  return (
    MACOS_PERMISSION_APPS.has(app.bundleId) ||
    scriptedApps().some((scripted) => scripted.bundleId === app.bundleId)
  );
}
