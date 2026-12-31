import { shownName, withoutWww } from "@instrument-org/shared";

import { type PermissionAsk } from "../../schemas/chat-state";

export const MESSAGES_FOLDER = "Library/Messages";

/**
 * Where Messages keeps the photos and files of its conversations. Newer
 * macOS guards it apart from the folder around it, so it takes a yes of its own.
 */
export const MESSAGES_ATTACHMENTS_FOLDER = `${MESSAGES_FOLDER}/Attachments`;

export const VOICE_MEMOS_FOLDER =
  "Library/Group Containers/group.com.apple.VoiceMemos.shared";

export const CALL_HISTORY_FOLDER = "Library/Application Support/CallHistoryDB";

export const SAFARI_FOLDER = "Library/Safari";

/** A folder one of Apple's own apps keeps its data in, that a bundled app reads. */
export interface AppleAppFolder {
  bundleId: string;
  /** From the home folder. */
  folder: string;
  /** The folder's name as an ask says it, where that isn't the app's. */
  folderName?: string;
  /** What is in it, as the person is told. */
  holds: string;
  /** What the app is called in Apps. */
  name: string;
  /** The bundled server that reads it. */
  server: string;
}

/**
 * The folders of Apple's own apps, from the home folder, that the app's
 * tools read. macOS refuses them to every app with no prompt, and
 * opens one to an app for good when the person chooses it in that app's
 * folder panel. System Settings has no switch for any of them, and adding
 * Voice Memos' there opens nothing.
 */
const APPLE_APP_FOLDERS: readonly AppleAppFolder[] = [
  {
    bundleId: "com.apple.MobileSMS",
    folder: MESSAGES_FOLDER,
    holds: "messages",
    name: "Messages",
    server: "apple-messages",
  },
  {
    bundleId: "com.apple.mobilephone",
    folder: CALL_HISTORY_FOLDER,
    holds: "call list",
    name: "Phone",
    server: "apple-phone",
  },
  {
    bundleId: "com.apple.Safari",
    folder: SAFARI_FOLDER,
    folderName: "Safari",
    holds: "Safari bookmarks and history",
    name: "Safari bookmarks and history",
    server: "apple-safari",
  },
  {
    bundleId: "com.apple.VoiceMemos",
    folder: VOICE_MEMOS_FOLDER,
    holds: "voice memos",
    name: "Voice Memos",
    server: "apple-voice-memos",
  },
];

/** Each of those folders in `home`, with the app it belongs to. */
export function appleAppFoldersIn(
  home: string,
): { app: AppleAppFolder; path: string }[] {
  return APPLE_APP_FOLDERS.map((app) => ({
    app,
    path: `${home}/${app.folder}`,
  }));
}

/** The Apple app whose folder `hostPath` is, or is in, where the app's tools read it. */
export function appleAppFolderOf(hostPath: string): AppleAppFolder | undefined {
  return APPLE_APP_FOLDERS.find(({ folder }) =>
    `${hostPath}/`.includes(`/${folder}/`),
  );
}

/** Whether `hostPath` is the folder of the photos and files in Messages' conversations. */
export function isMessagesAttachments(hostPath: string): boolean {
  return hostPath.endsWith(`/${MESSAGES_ATTACHMENTS_FOLDER}`);
}

/**
 * The folder or app an ask is about, as a line names it: a folder's name in
 * curly quotes, as a name the person chose, and an app's name as the app
 * calls itself.
 */
export function askTargetName(
  kind: PermissionAsk["kind"],
  target: string,
): string {
  if (kind !== "folder") {
    return target;
  }
  const app = appleAppFolderOf(target);
  return `“${app !== undefined && target.endsWith(app.folder) ? (app.folderName ?? app.name) : shownName(target)}”`;
}

/** A page's site as a line names it, its host without `www.`; undefined for no address or one with no host. */
export function siteOf(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    return withoutWww(new URL(url).hostname) || undefined;
  } catch {
    return undefined;
  }
}
