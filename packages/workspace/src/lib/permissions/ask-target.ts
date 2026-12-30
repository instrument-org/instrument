import { shownName, withoutWww } from "@instrument-org/shared";

import { type PermissionAsk } from "../../schemas/chat-state";

export const MESSAGES_FOLDER = "Library/Messages";

/**
 * Where Messages keeps the photos and files of its conversations. Newer
 * macOS guards it apart from the folder around it, so it takes a yes of its own.
 */
const MESSAGES_ATTACHMENTS_FOLDER = `${MESSAGES_FOLDER}/Attachments`;

export const VOICE_MEMOS_FOLDER =
  "Library/Group Containers/group.com.apple.VoiceMemos.shared";

export const CALL_HISTORY_FOLDER = "Library/Application Support/CallHistoryDB";

/**
 * The folders of Apple's own apps, from the home folder, that the app's
 * tools read, each with the bundled server that reads it and what is in it,
 * as the person is told. macOS refuses them to every app with no prompt, and
 * opens one to an app for good when the person chooses it in that app's
 * folder panel. System Settings has no switch for any of them, and adding
 * Voice Memos' there opens nothing.
 */
const APPLE_APP_FOLDERS = [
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
    bundleId: "com.apple.VoiceMemos",
    folder: VOICE_MEMOS_FOLDER,
    holds: "voice memos",
    name: "Voice Memos",
    server: "apple-voice-memos",
  },
] as const;

export type AppleAppFolder = (typeof APPLE_APP_FOLDERS)[number];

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
  return `“${app !== undefined && target.endsWith(app.folder) ? app.name : shownName(target)}”`;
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
