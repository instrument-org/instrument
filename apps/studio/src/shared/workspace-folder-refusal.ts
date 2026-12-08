import { APP_NAME } from "@instrument-org/shared";
import { z } from "zod";

/**
 * What's wrong with a folder as an Instrument folder, wherever one is picked,
 * opened or found at launch (`workspace-folder-check.ts`): a refusal no one
 * can go past, kept to the places the app itself would break, or a warning
 * the person can.
 */
export const FolderRefusalSchema = z.enum([
  /** The home folder itself, whose `.instrument` is the app's own `~/.instrument`. */
  "home",
  /** The app's own data, its install folder, or `~/.instrument`, at or inside. */
  "own-data",
  /** Inside another workspace this computer knows, or with one inside it. */
  "other-workspace",
]);

export type FolderRefusal = z.output<typeof FolderRefusalSchema>;

export const FolderWarningSchema = z.enum([
  /** A folder with the home folder in it: `/Users`, `C:\Users`, the disk the home folder is on. */
  "around-home",
  /** Documents, Desktop, Downloads or iCloud Drive itself, which have the person's other files in them. */
  "personal",
  /** A folder the system empties on its own, at or inside. */
  "temporary",
  /** Where other programs keep sign-ins or what runs at login, at or inside. */
  "sign-ins",
  /** The top of a disk, or the folder disks are mounted in. */
  "drive",
  /** A folder the operating system keeps for itself, at or inside. */
  "system",
  /** Where apps keep their settings and data (`~/Library`, `AppData`, `~/.config`, a hidden folder in the home folder), at or inside, or a folder around the app's own data. */
  "apps-data",
]);

export type FolderWarning = z.output<typeof FolderWarningSchema>;

/**
 * What's wrong with the folder and what to pick instead, said to the person
 * as `${why}, so ${instead}.` once they picked it, or as `${why}.` where the
 * app found it already in use.
 */
export const FOLDER_REFUSAL_COPY: Record<
  FolderRefusal,
  { instead: string; why: string }
> = {
  home: {
    instead: "pick or make a folder inside it",
    why: "Your home folder has everything in it",
  },
  "other-workspace": {
    instead: "pick a different folder",
    why: "That folder is inside another Instrument folder or has one in it",
  },
  "own-data": {
    instead: "pick a folder in your home folder instead",
    why: `${APP_NAME} keeps its own files in that folder`,
  },
};

/** The sentence for a folder the person picked. */
export function folderRefusalSentence(refusal: FolderRefusal): string {
  const { instead, why } = FOLDER_REFUSAL_COPY[refusal];
  return `${why}, so ${instead}.`;
}

/**
 * What the folder that holds a picked one is for, and what that risks, said
 * under the folder where the person picks it. Only the places where
 * something goes wrong without the person noticing are said at all.
 */
export const FOLDER_WARNING_COPY: Partial<Record<FolderWarning, string>> = {
  "apps-data":
    "This is inside a folder where apps keep their own settings and data. Chats could change them.",
  "sign-ins":
    "This is inside a folder where other apps keep sign-ins or settings that run when you log in. Chats could change them.",
  temporary:
    "This is inside a temporary folder, which your computer empties on its own. Your chats could be deleted.",
};

/** The warning for a folder the person picked, where it has one worth saying. */
export function folderWarningSentence(
  warning: FolderWarning,
): string | undefined {
  return FOLDER_WARNING_COPY[warning];
}

/**
 * The cloud service that syncs a folder (`cloudServiceOf`): iCloud Drive
 * (Desktop and Documents when iCloud syncs them too), a service in the
 * Mac's cloud storage, or OneDrive on Windows. `other` is a service the
 * app has no name for.
 */
export const CloudServiceSchema = z.enum([
  "icloud-drive",
  "dropbox",
  "google-drive",
  "onedrive",
  "box",
  "other",
]);

export type CloudService = z.output<typeof CloudServiceSchema>;

const CLOUD_SERVICE_NAMES: Record<CloudService, string> = {
  box: "Box",
  dropbox: "Dropbox",
  "google-drive": "Google Drive",
  "icloud-drive": "iCloud Drive",
  onedrive: "OneDrive",
  other: "a synced cloud folder",
};

/** The warning for a picked folder a cloud service syncs. */
export function cloudFolderSentence(service: CloudService): string {
  return `This is in ${CLOUD_SERVICE_NAMES[service]}. Syncing can slow ${APP_NAME} down or keep your chats from opening.`;
}

/** What Settings says of an Instrument folder a cloud service syncs. */
export function cloudWorkspaceSentence(service: CloudService): string {
  return `Your Instrument folder is in ${CLOUD_SERVICE_NAMES[service]}. Syncing can slow ${APP_NAME} down or keep your chats from opening.`;
}
