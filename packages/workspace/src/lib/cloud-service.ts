import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  type CloudService,
  HOME_CLOUD_FOLDERS,
} from "../schemas/cloud-service";

export {
  type CloudService,
  CloudServiceSchema,
} from "../schemas/cloud-service";

type Platform = "darwin" | "linux" | "win32";

/** What says which of this computer's folders a cloud service syncs (`cloudServiceOf`). */
export interface CloudFacts {
  home: string;
  /** The OneDrive folders Windows names (`%OneDrive%` and its two kinds); ignored elsewhere. */
  oneDriveDirs: string[];
  platform: Platform;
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
 * puts Desktop and Documents, or in the home folder's Dropbox, Box or
 * iCloud Drive folder. Google Drive on Windows is a drive of its own, which
 * nothing here tells from another disk.
 */
export function cloudServiceOf(
  folder: string,
  facts: CloudFacts,
): CloudService | undefined {
  const { home, platform } = facts;
  const { key, paths, within } = spelling(platform);
  if (platform === "win32") {
    return facts.oneDriveDirs.some((dir) => within(folder, dir))
      ? "onedrive"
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
  return cloudServiceOf(resolved, {
    home,
    oneDriveDirs: oneDriveDirsHere(),
    platform,
    syncsToICloud: (name) => synced && name === inside,
  });
}
