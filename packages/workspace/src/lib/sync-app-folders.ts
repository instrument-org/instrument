// Which folders Dropbox, Nextcloud, ownCloud and Syncthing sync, told by what
// each app leaves on the disk. Every look is a stat, a small settings file or
// one short listing, and one that fails recognizes nothing.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { type CloudService } from "../schemas/cloud-service";
import { hostPathWithin } from "./host-path";

/** A file check asks once per file, and these answers rarely change. */
const FRESH_FOR_MS = 30_000;
/** A settings file larger than this is not read. */
const LONGEST_SETTINGS = 1024 * 1024;
/** Entries of one folder looked through for Nextcloud's database. */
const MOST_ENTRIES = 5000;

/** Read at load, as `ONE_DRIVE_DIRS` is: a shell command's guard refuses `process.env`. */
const ENV = {
  appData: process.env.APPDATA,
  localAppData: process.env.LOCALAPPDATA,
  xdgConfigHome: process.env.XDG_CONFIG_HOME,
};

/** The settings files that name each app's folders, wherever this computer may have them. */
export interface SyncAppSettings {
  dropbox: string[];
  nextcloud: string[];
  owncloud: string[];
}

/** Where the apps keep those files on `platform`, as each documents it. */
export function syncAppSettings({
  env = ENV,
  home,
  platform = process.platform,
}: {
  env?: Partial<typeof ENV>;
  home: string;
  platform?: NodeJS.Platform;
}): SyncAppSettings {
  const { join } = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") {
    const roaming = env.appData || join(home, "AppData", "Roaming");
    const local = env.localAppData || join(home, "AppData", "Local");
    return {
      dropbox: [roaming, local].map((dir) => join(dir, "Dropbox", "info.json")),
      nextcloud: [join(roaming, "Nextcloud", "nextcloud.cfg")],
      owncloud: [join(roaming, "ownCloud", "owncloud.cfg")],
    };
  }
  const isMac = platform === "darwin";
  const config = isMac
    ? join(home, "Library", "Preferences")
    : // A relative one is to be ignored, by the XDG specification.
      env.xdgConfigHome?.startsWith("/")
      ? env.xdgConfigHome
      : join(home, ".config");
  // A Flatpak has a config folder of its own.
  const flatpak = join(
    home,
    ".var/app/com.nextcloud.desktopclient.nextcloud/config",
  );
  return {
    dropbox: [join(home, ".dropbox", "info.json")],
    // On a Mac, Nextcloud 33 and later keeps it in its sandbox container,
    // which macOS asks the person about before another app reads it.
    nextcloud: (isMac ? [config] : [config, flatpak]).map((dir) =>
      join(dir, "Nextcloud", "nextcloud.cfg"),
    ),
    owncloud: [join(config, "ownCloud", "owncloud.cfg")],
  };
}

/** The folder of each account in Dropbox's `info.json`. */
export function dropboxFolders(info: string): string[] {
  let accounts: unknown;
  try {
    accounts = JSON.parse(info);
  } catch {
    return [];
  }
  const known = z.record(z.string(), z.unknown()).safeParse(accounts);
  return Object.values(known.data ?? {}).flatMap((account) => {
    const { data } = z.object({ path: z.string() }).safeParse(account);
    return data ? [data.path] : [];
  });
}

/** A folder Nextcloud's or ownCloud's settings name, and the database the app keeps at its root. */
interface SyncedFolder {
  database: string;
  root: string;
}

/**
 * The folders in Nextcloud's or ownCloud's settings, an INI file Qt writes:
 * `0\Folders\1\localPath=…` with `0\Folders\1\journalPath=…` beside it.
 */
export function nextcloudFolders(settings: string): SyncedFolder[] {
  const byFolder = new Map<string, { database?: string; root?: string }>();
  for (const line of settings.split(/\r?\n/)) {
    const [, folder, name, value] =
      /^(.+)\\(localPath|journalPath)=(.*)$/.exec(line) ?? [];
    if (folder === undefined || value === undefined) {
      continue;
    }
    const known = byFolder.get(folder) ?? {};
    known[name === "localPath" ? "root" : "database"] = iniText(value);
    byFolder.set(folder, known);
  }
  return [...byFolder.values()].flatMap(({ database, root }) =>
    database && root ? [{ database, root }] : [],
  );
}

/** A value as Qt escapes it: quoted where it has a comma or the like, `\\` for a backslash, `\x` and hex digits for a letter. */
function iniText(value: string): string {
  return value
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .replace(
      /\\(?:x([0-9a-f]{1,4})|(.))/gi,
      (_, code: string | undefined, escaped: string | undefined) =>
        code === undefined
          ? (escaped ?? "")
          : String.fromCharCode(Number.parseInt(code, 16)),
    );
}

/**
 * The service whose app syncs `folder`, given in each way it is spelled (as
 * asked for, and last with its links resolved), or undefined:
 *
 * - Dropbox: in a folder its `info.json` names, wherever it was moved.
 * - Nextcloud and ownCloud: in a folder their settings name that still has
 *   the app's database at its root, since the settings outlast the app.
 * - Syncthing: in a folder with its marker, `.stfolder`, which the app makes
 *   in each folder it syncs and takes away when it stops.
 * - Nextcloud on a Mac, whose settings can't be read: in a folder in the home
 *   folder with its database (`hasNextcloudDatabase`).
 */
export function serviceOnDisk(
  folder: string[],
  {
    home = os.homedir(),
    platform = process.platform,
    settings = syncAppSettings({ home, platform }),
  }: {
    home?: string;
    platform?: NodeJS.Platform;
    settings?: SyncAppSettings;
  } = {},
): CloudService | undefined {
  const isIn = (root: string) =>
    path.isAbsolute(root) &&
    folder.some((spelled) => hostPathWithin(root, spelled) !== null);

  if (settings.dropbox.some((file) => foldersIn.dropbox(file).some(isIn))) {
    return "dropbox";
  }
  for (const service of ["nextcloud", "owncloud"] as const) {
    const isSynced = settings[service].some((file) =>
      foldersIn.nextcloud(file).some(
        // The disk is asked only about a folder `folder` is in.
        ({ database, root }) =>
          isIn(root) && isThere(path.join(root, database)),
      ),
    );
    if (isSynced) {
      return service;
    }
  }
  const resolved = folder.at(-1);
  const above = resolved === undefined ? [] : withParents(resolved);
  if (above.some((dir) => isThere(path.join(dir, ".stfolder")))) {
    return "syncthing";
  }
  return platform === "darwin" &&
    above.some((dir) => isListable(dir, home) && hasNextcloudDatabase(dir))
    ? "nextcloud"
    : undefined;
}

/** `folder` and every folder it is in, nearest first. */
function withParents(folder: string): string[] {
  const parent = path.dirname(folder);
  return parent === folder ? [folder] : [folder, ...withParents(parent)];
}

function isThere(file: string): boolean {
  try {
    return fs.statSync(file, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}

/** The folders in a Mac's home folder that macOS asks the person about before an app lists them, or that hold other apps' data. */
const UNLISTED = ["Desktop", "Documents", "Downloads", "Library"];

/** Whether `dir` is inside `home` and macOS lets it be listed without asking the person. */
function isListable(dir: string, home: string): boolean {
  const within = hostPathWithin(home, dir);
  return (
    within !== null &&
    within !== "/" &&
    !UNLISTED.some((name) => hostPathWithin(path.join(home, name), dir))
  );
}

/**
 * Whether `dir` has the database Nextcloud keeps at the root of a folder it
 * syncs, `.sync_` and 12 hex digits made from the account, so it is found
 * only by listing. ownCloud's has had the one name `.sync_journal.db` since
 * 2.9.
 */
const hasNextcloudDatabase = recently((dir: string) => {
  let listing: fs.Dir | undefined;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- outside iCloud Drive and the folders macOS asks about, and stopped at `MOST_ENTRIES`
    listing = fs.opendirSync(dir, { bufferSize: 512 });
    for (let looked = 0; looked < MOST_ENTRIES; looked += 1) {
      // oxlint-disable-next-line studio/no-sync-content-read -- the listing's next entry
      const entry = listing.readSync();
      if (entry === null) {
        return false;
      }
      if (/^\.sync_[0-9a-f]{12}\.db$/.test(entry.name)) {
        return true;
      }
    }
    return false;
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a folder that can't be listed is only not recognized
  } catch {
    return false;
  } finally {
    listing?.closeSync();
  }
});

/** The folders each app's settings file names, none for a file that is missing or can't be read. */
const foldersIn = {
  dropbox: recently((file: string) => dropboxFolders(settingsText(file))),
  nextcloud: recently((file: string) => nextcloudFolders(settingsText(file))),
};

function settingsText(file: string): string {
  try {
    const stats = fs.statSync(file);
    return stats.isFile() && stats.size <= LONGEST_SETTINGS
      ? // oxlint-disable-next-line studio/no-sync-content-read -- an app's own settings on this disk, which no service syncs
        fs.readFileSync(file, "utf8")
      : "";
    // oxlint-disable-next-line studio/no-read-error-as-missing -- nothing writes it back, and an app's folders are then only not recognized
  } catch {
    return "";
  }
}

/** `look`, with each answer given again for `FRESH_FOR_MS`. */
function recently<T>(look: (at: string) => T): (at: string) => T {
  const answers = new Map<string, { answer: T; askedAt: number }>();
  return (at) => {
    const known = answers.get(at);
    if (known && Date.now() - known.askedAt < FRESH_FOR_MS) {
      return known.answer;
    }
    if (answers.size >= 1000) {
      answers.clear();
    }
    const answer = look(at);
    answers.set(at, { answer, askedAt: Date.now() });
    return answer;
  };
}
