import { type AppFlavor } from "@instrument-org/shared";

/**
 * The installed app's tray icon on Windows, the same in every version, so
 * the taskbar's choice to show it or keep it under ^ outlives an update.
 * Never to change: a new one is a new icon to Windows, back under ^.
 */
const RELEASE_TRAY_GUID = "844499f9-79fc-4d0d-b8d4-5d547bd0aeac";

/**
 * The GUID `new Tray` takes for the app's icon: on Windows the installed
 * app's, and none elsewhere. None for a preview or a development run
 * either: Windows ties a GUID to the signature or, unsigned, to the program's
 * path, and refuses the icon of a second program that claims it, so a
 * preview beside the installed app would come up with no icon.
 */
export function trayGuidOf(
  platform: NodeJS.Platform,
  flavor: AppFlavor,
): string | undefined {
  return platform === "win32" && flavor.kind === "release"
    ? RELEASE_TRAY_GUID
    : undefined;
}
