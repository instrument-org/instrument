import { APP_NAME } from "@instrument-org/shared";
import { type BrowserWindow, systemPreferences } from "electron";
import semver from "semver";

import {
  dataAccess,
  locationAccess,
  type DataKind,
  notificationStatus,
} from "../lib/mac-native";
import { localNetworkAccess } from "../lib/local-network";
import { focusAppWindow } from "./foreground";
import { openStepsWindow } from "./steps-window";

/**
 * What to do in the pane of the Mac's settings the app just opened, on a
 * card beside its window: one sentence naming the app as the pane's list
 * shows it, and for a pane whose answer the app can read, a line saying so
 * once the switch is on. The card draws no switch and no row of the pane,
 * which would read as the thing to press.
 */

/** The bundle id of the Mac's settings app, whose window the card stands beside. */
const SYSTEM_SETTINGS = "com.apple.systempreferences";

/** A pane of Privacy & Security by its anchor in the settings link, or the notifications pane. */
export type PrivacyPane =
  | "Automation"
  | "Calendars"
  | "Camera"
  | "Contacts"
  | "FilesAndFolders"
  | "LocalNetwork"
  | "LocationServices"
  | "Media"
  | "Microphone"
  | "Notifications"
  | "Photos"
  | "Reminders";

const SWITCH_LINE = `Find ${APP_NAME} in this list and switch it on.`;

/** From macOS 27.3 an app's folders open from the ⓘ beside it; before, they are listed under it. */
function folderLine() {
  const version = semver.coerce(process.getSystemVersion());
  return version && semver.gte(version, "27.3.0")
    ? // copy: jeremy
      `Click ⓘ next to ${APP_NAME}, then turn on the folder.`
    : `Find ${APP_NAME} in this list and turn on the folder under it.`;
}

const dataAllowed = (kind: DataKind) => async () =>
  (await dataAccess(kind)).status === "allowed";
const mediaAllowed = (kind: "camera" | "microphone") => () =>
  Promise.resolve(systemPreferences.getMediaAccessStatus(kind) === "granted");

/** Each pane's card: its title, its sentence, and where the app can read the answer, how, and what the card says then. */
const PANES: Record<
  PrivacyPane,
  {
    allowed?: { done: string; read: () => Promise<boolean> };
    line: string;
    title: string;
  }
> = {
  Automation: {
    line: `Find ${APP_NAME} in this list and turn on the app under it.`,
    title: "Automation",
  },
  Calendars: {
    allowed: { done: "Calendar access is on.", read: dataAllowed("calendars") },
    line: SWITCH_LINE,
    title: "Calendar access",
  },
  Camera: {
    allowed: { done: "Camera access is on.", read: mediaAllowed("camera") },
    line: SWITCH_LINE,
    title: "Camera access",
  },
  Contacts: {
    allowed: { done: "Contacts access is on.", read: dataAllowed("contacts") },
    line: SWITCH_LINE,
    title: "Contacts access",
  },
  FilesAndFolders: {
    get line() {
      return folderLine();
    },
    title: "Folder access",
  },
  LocalNetwork: {
    allowed: {
      done: "Local network access is on.",
      read: async () => (await localNetworkAccess()) === "allowed",
    },
    line: SWITCH_LINE,
    title: "Local network access",
  },
  LocationServices: {
    allowed: {
      done: "Location access is on.",
      read: async () =>
        (await locationAccess({ request: false })) === "allowed",
    },
    line: SWITCH_LINE,
    title: "Location access",
  },
  Media: {
    allowed: { done: "Music access is on.", read: dataAllowed("music") },
    line: SWITCH_LINE,
    title: "Music access",
  },
  Microphone: {
    allowed: {
      done: "Microphone access is on.",
      read: mediaAllowed("microphone"),
    },
    line: SWITCH_LINE,
    title: "Microphone access",
  },
  Notifications: {
    allowed: {
      done: "Notifications are on.",
      read: async () => (await notificationStatus()).status === "allowed",
    },
    line: `Turn on Allow notifications for ${APP_NAME}.`,
    title: "Notifications",
  },
  Photos: {
    allowed: { done: "Photos access is on.", read: dataAllowed("photos") },
    line: SWITCH_LINE,
    title: "Photos access",
  },
  Reminders: {
    allowed: {
      done: "Reminders access is on.",
      read: dataAllowed("reminders"),
    },
    line: SWITCH_LINE,
    title: "Reminders access",
  },
};

/** Puts up the card for `pane` beside the Mac's settings, from the app window `opener`. Nothing off a Mac. */
export function showPrivacyPaneSteps(
  pane: PrivacyPane,
  opener: BrowserWindow | null,
) {
  if (process.platform !== "darwin") {
    return;
  }
  const { allowed, line, title } = PANES[pane];
  const card = openStepsWindow(
    { line, title },
    {
      beside: { bundleId: SYSTEM_SETTINGS },
      onAction: (action) => {
        if (action === "back") {
          card?.close();
          focusAppWindow();
        }
      },
      opener,
      ...(allowed && {
        watch: async () =>
          (await allowed.read())
            ? {
                button: { action: "back", label: `Back to ${APP_NAME}` },
                done: allowed.done,
                title,
              }
            : undefined,
      }),
    },
  );
}
