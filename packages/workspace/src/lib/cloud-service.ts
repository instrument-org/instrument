import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import {
  type CloudService,
  HOME_CLOUD_FOLDERS,
} from "../schemas/cloud-service";
import { serviceOnDisk } from "./sync-app-folders";
import { currentUserText, fixedDriveLabel } from "./windows-drive-facts";

export {
  type CloudService,
  CloudServiceSchema,
} from "../schemas/cloud-service";
export { serviceOnDisk } from "./sync-app-folders";

type Platform = "darwin" | "linux" | "win32";

/** What says which of this computer's folders a cloud service syncs (`cloudServiceOf`). */
export interface CloudFacts {
  /** Google Drive's folders on Windows (`googleDriveRootsHere`); ignored elsewhere. */
  googleDriveRoots: string[];
  home: string;
  /** The OneDrive folders Windows names (`%OneDrive%` and its two kinds); ignored elsewhere. */
  oneDriveDirs: string[];
  platform: Platform;
  /**
   * The service that what its app leaves on the disk says syncs a folder
   * (`serviceOnDisk`), asked only for one no other fact here places.
   */
  serviceOnDisk: (folder: string) => CloudService | undefined;
  /**
   * Whether iCloud syncs the Mac's Desktop or Documents folder, asked only
   * for a folder inside one of them.
   */
  syncsToICloud: (folder: "Desktop" | "Documents") => boolean;
}

/** The services the Mac's cloud storage folders are named for, by the start of their name. */
const CLOUD_STORAGE_NAMES: [string, CloudService][] = [
  ["box", "box"],
  ["dropbox", "dropbox"],
  ["googledrive", "google-drive"],
  ["icloud drive", "icloud-drive"],
  ["onedrive", "onedrive"],
];

/** Paths as `platform` spells and compares them: by case except on Linux. */
function spelling(platform: Platform) {
  const paths = platform === "win32" ? path.win32 : path.posix;
  const key = (spelled: string) => {
    const resolved = paths.resolve(spelled);
    return platform === "linux" ? resolved : resolved.toLowerCase();
  };
  const within = (inner: string, outer: string) => {
    const relative = paths.relative(key(outer), key(inner));
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(`..${paths.sep}`) &&
        !paths.isAbsolute(relative))
    );
  };
  return { key, paths, within };
}

/**
 * The cloud service that syncs `folder`, with its links resolved, or
 * undefined for a folder kept only on this computer: on a Mac, anything in
 * iCloud Drive (`~/Library/Mobile Documents`), in a service's folder in
 * `~/Library/CloudStorage`, or in Desktop or Documents while iCloud syncs
 * them; on Windows, anything in a OneDrive folder, where Known Folder Move
 * puts Desktop and Documents, in Google Drive's own drive or folder, or in
 * the home folder's Dropbox, Box or iCloud Drive folder; and anywhere, in a
 * folder Dropbox, Nextcloud, ownCloud or Syncthing says it syncs
 * (`serviceOnDisk`).
 */
export function cloudServiceOf(
  folder: string,
  facts: CloudFacts,
): CloudService | undefined {
  return serviceByPlace(folder, facts) ?? facts.serviceOnDisk(folder);
}

/** The service told by where `folder` is and what the system says of it. */
function serviceByPlace(
  folder: string,
  facts: CloudFacts,
): CloudService | undefined {
  const { home, platform } = facts;
  const { key, paths, within } = spelling(platform);
  if (platform === "win32") {
    if (facts.oneDriveDirs.some((dir) => within(folder, dir))) {
      return "onedrive";
    }
    return facts.googleDriveRoots.some((root) => within(folder, root))
      ? "google-drive"
      : HOME_CLOUD_FOLDERS.find(({ name }) =>
          within(folder, paths.join(home, name)),
        )?.service;
  }
  if (platform !== "darwin") {
    return undefined;
  }
  const library = paths.join(home, "Library");
  if (within(folder, paths.join(library, "Mobile Documents"))) {
    return "icloud-drive";
  }
  const cloudStorage = paths.join(library, "CloudStorage");
  if (within(folder, cloudStorage) && key(folder) !== key(cloudStorage)) {
    const name = paths
      .relative(key(cloudStorage), key(folder))
      .split(paths.sep)[0]
      ?.toLowerCase();
    return (
      CLOUD_STORAGE_NAMES.find(([prefix]) => name?.startsWith(prefix))?.[1] ??
      "other"
    );
  }
  const synced = (["Desktop", "Documents"] as const).find(
    (name) =>
      within(folder, paths.join(home, name)) && facts.syncsToICloud(name),
  );
  return synced === undefined ? undefined : "icloud-drive";
}

/**
 * The OneDrive folders Windows names in the environment, read at load: the
 * permission rules ask for them while a shell command runs, when the shell's
 * guard refuses any read of `process.env`.
 */
const ONE_DRIVE_DIRS = [
  process.env.OneDrive,
  process.env.OneDriveConsumer,
  process.env.OneDriveCommercial,
].filter((dir): dir is string => dir !== undefined && dir !== "");

/** The OneDrive folders Windows names. */
export function oneDriveDirsHere(): string[] {
  return [...ONE_DRIVE_DIRS];
}

/** What Google Drive's app and Windows say of where it keeps its files. */
interface GoogleDriveFacts {
  home: string;
  /** The label of the fixed disk at a drive's root (`G:\`). */
  labelOf: (root: string) => string | undefined;
  /** The app's settings for each account signed in, as JSON. */
  preferences: string | undefined;
}

/**
 * The app's settings for each account. `mount_point_path` is there only once
 * the person or their company picked where Google Drive goes.
 */
const GoogleDrivePreferencesSchema = z.object({
  per_account_preferences: z.array(
    z.object({
      value: z.object({ mount_point_path: z.string().nullish() }),
    }),
  ),
});

function googleDriveAccounts(preferences: string | undefined) {
  try {
    return GoogleDrivePreferencesSchema.parse(JSON.parse(preferences ?? ""))
      .per_account_preferences;
  } catch {
    return [];
  }
}

/**
 * Google Drive's folders on Windows that have `folder` in them, which is one
 * folder however it is spelled (through a link and with it resolved):
 *
 * - The drive the app shows its files on, a fixed disk told by its label,
 *   "Google Drive", with the account before it where there are several. The
 *   letter differs from computer to computer, and the folders on it are named
 *   in the person's language.
 * - A folder picked in its place, which its settings name. A letter there is
 *   left to the label, since the settings outlast the app and another disk
 *   may have the letter.
 * - `My Drive` in the home folder, where the app puts files it mirrors, while
 *   an account is signed in. One picked elsewhere, or named in another
 *   language, is only in the app's own database, and isn't known.
 */
export function googleDriveRoots(
  folder: string[],
  { home, labelOf, preferences }: GoogleDriveFacts,
): string[] {
  const { paths, within } = spelling("win32");
  const drives = folder
    .map((spelled) => paths.parse(spelled).root)
    .filter((root) => {
      const label = /^[a-z]:\\$/i.test(root) ? labelOf(root) : undefined;
      // oxlint-disable-next-line studio/no-word-matching -- the label Google Drive gives its drive, which has no other mark: Windows sees a plain FAT32 disk
      return label === "Google Drive" || label?.endsWith(" - Google Drive");
    });
  const accounts = googleDriveAccounts(preferences);
  const picked = accounts
    .map(({ value }) => value.mount_point_path ?? "")
    .filter((at) => /^[a-z]:[\\/]./i.test(at));
  const mirrored = accounts.length > 0 ? [paths.join(home, "My Drive")] : [];
  return [...new Set([...drives, ...picked, ...mirrored])].filter((root) =>
    folder.some((spelled) => within(spelled, root)),
  );
}

/**
 * `googleDriveRoots` for this computer. Asks only about the drive `folder` is
 * on, never a network one, so it waits on no disk but one the caller has
 * already looked at to resolve `folder`'s links.
 */
export function googleDriveRootsHere(
  folder: string[],
  home = os.homedir(),
): string[] {
  return process.platform === "win32"
    ? googleDriveRoots(folder, {
        home,
        labelOf: fixedDriveLabel,
        preferences: currentUserText(
          "Software\\Google\\DriveFS",
          "PerAccountPreferences",
        ),
      })
    : [];
}

/** The Finder's iCloud setting per folder, read once a process. */
const finderSettings = new Map<"Desktop" | "Documents", Promise<boolean>>();

/**
 * Whether the Finder's "Desktop & Documents Folders" setting for iCloud
 * Drive is on for `folder`, from its preferences (`FXICloudDriveDesktop`,
 * `FXICloudDriveDocuments`). A setting that can't be read is taken as off:
 * there is none until iCloud has synced the folder on this Mac.
 */
function finderSyncsToICloud(folder: "Desktop" | "Documents") {
  let known = finderSettings.get(folder);
  if (known === undefined) {
    known = new Promise<boolean>((resolve) => {
      execFile(
        "/usr/bin/defaults",
        ["read", "com.apple.finder", `FXICloudDrive${folder}`],
        { encoding: "utf8", timeout: 2000 },
        (error, stdout) => {
          resolve(error === null && stdout.trim() === "1");
        },
      );
    });
    finderSettings.set(folder, known);
  }
  return known;
}

/** `folder` with its links resolved, as far up as it exists. */
async function resolvedPath(folder: string): Promise<string> {
  const missing: string[] = [];
  for (let existing = path.resolve(folder); ;) {
    try {
      return path.join(await realpath(existing), ...missing);
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) {
        return path.resolve(folder);
      }
      missing.unshift(path.basename(existing));
      existing = parent;
    }
  }
}

/** `cloudServiceOf` for this computer, with `folder`'s links resolved. */
export async function findCloudService(
  folder: string,
): Promise<CloudService | undefined> {
  const platform: Platform =
    process.platform === "win32" || process.platform === "darwin"
      ? process.platform
      : "linux";
  const [resolved, home] = await Promise.all([
    resolvedPath(folder),
    resolvedPath(os.homedir()),
  ]);
  // The Finder's setting is read only for a folder it could cover.
  const { within } = spelling(platform);
  const inside = (["Desktop", "Documents"] as const).find((name) =>
    within(resolved, path.join(home, name)),
  );
  const synced =
    platform === "darwin" &&
    inside !== undefined &&
    (await finderSyncsToICloud(inside));
  const googleDrive = googleDriveRootsHere([folder, resolved]);
  return cloudServiceOf(resolved, {
    googleDriveRoots: await Promise.all(googleDrive.map(resolvedPath)),
    home,
    oneDriveDirs: oneDriveDirsHere(),
    platform,
    serviceOnDisk: (at) => serviceOnDisk([folder, at], { home }),
    syncsToICloud: (name) => synced && name === inside,
  });
}
