import { APP_NAME } from "@instrument-org/shared/constants";

/**
 * The reason macOS shows when it asks the person about each thing it guards,
 * in the packaged app's Info.plist and in the dev clone's
 * (`scripts/dev-supervisor.ts`). Without one macOS refuses some of them
 * (Automation, the calendar, the microphone) and never asks.
 */
export const MAC_USAGE_DESCRIPTIONS = {
  // Why the system's own ask names a reason: without these macOS asks for
  // each protected folder with generic text. Each is raised the first time
  // a task is handed the folder.
  NSAppDataUsageDescription: `${APP_NAME} reads another app's files when you ask it to work with them.`,
  // Asked the first time a task reads or adds to each, through the
  // bundled Mac helper behind the agent's `calendar` and `contacts`
  // commands.
  NSContactsUsageDescription: `${APP_NAME} looks people up in your contacts when you ask it to, like an email address or a birthday.`,
  NSCalendarsFullAccessUsageDescription: `${APP_NAME} reads and adds to your calendars when you ask it to, like checking tomorrow or adding a meeting.`,
  NSCalendarsUsageDescription: `${APP_NAME} reads and adds to your calendars when you ask it to, like checking tomorrow or adding a meeting.`,
  NSAppleMusicUsageDescription: `${APP_NAME} reads your music library when you ask it to, like your most played songs or a playlist.`,
  NSPhotoLibraryUsageDescription: `${APP_NAME} finds, copies and deletes your photos when you ask it to, like the blurry ones from a trip.`,
  NSRemindersFullAccessUsageDescription: `${APP_NAME} reads and adds to your reminders when you ask it to, like what is due today or a new reminder.`,
  NSRemindersUsageDescription: `${APP_NAME} reads and adds to your reminders when you ask it to, like what is due today or a new reminder.`,
  // Asked the first time a task controls each app, named in the ask.
  NSAppleEventsUsageDescription: `${APP_NAME} works in this app for you when you ask it to.`,
  NSDesktopFolderUsageDescription: `${APP_NAME} reads and writes files on your Desktop when you ask it to work there.`,
  NSDocumentsFolderUsageDescription: `${APP_NAME} reads and writes files in your Documents when you ask it to work there, and when your ${APP_NAME} folder is there.`,
  NSDownloadsFolderUsageDescription: `${APP_NAME} reads and writes files in your Downloads when you ask it to work there.`,
  // Asked the first time a page in the browser or a task reaches the local network, such as a page's video call.
  NSLocalNetworkUsageDescription:
    "Websites you open and tools for your tasks can use your local network to find and connect to devices.",
  // Asked the first time someone presses the mic to dictate, or a page in the browser asks for it.
  NSMicrophoneUsageDescription: `${APP_NAME} listens when you press the mic to dictate, and when a page you open asks for it, like a video call.`,
  // Asked the first time a page in the browser asks for the camera.
  NSCameraUsageDescription: `${APP_NAME} uses your camera when a page you open asks for it, like a video call.`,
  // Asked the first time a page in the browser asks for the computer's
  // location, or the person allows a chat to have it.
  NSLocationUsageDescription: `${APP_NAME} uses your location when you allow it for a page or a chat.`,
  NSNetworkVolumesUsageDescription: `${APP_NAME} reads and writes files on a network drive when you ask it to work there.`,
  NSRemovableVolumesUsageDescription: `${APP_NAME} reads and writes files on a removable drive when you ask it to work there.`,
} as const;
