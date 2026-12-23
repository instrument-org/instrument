import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { unique } from "radashi";
import { z } from "zod";

import { type KnownFolder, type WorkspaceConfig } from "../../types";
import { isSystemClutter } from "../system-clutter";
import { watch as fsWatch } from "../watcher-worker/client";
import { hasWorkspaceConfig, getWorkspaceConfig } from "../workspace-config";
import { iCloudContainersPath, iCloudDrivePath } from "./icloud-drive";

const ComputerPlaceSchema = z.object({
  /**
   * What the place is, which is what it wears in the sidebar: home, the
   * folder Instrument keeps its outcomes in, a folder a cloud service keeps
   * in step, a disk, or any other folder.
   */
  kind: z.enum(["cloud", "drive", "folder", "home", "output"]),
  name: z.string(),
  path: z.string(),
});
export const ComputerPlacesSchema = z.object({
  /**
   * The places under the sidebar's Favorites until the person changes them: the Instrument
   * folder, home, and the folders a person keeps things in.
   */
  favorites: ComputerPlaceSchema.array(),
  /** The disks and the cloud services' folders: the sidebar's Locations. */
  volumes: ComputerPlaceSchema.array(),
});
const run = promisify(execFile);

type ComputerPlace = z.output<typeof ComputerPlaceSchema>;
export type ComputerPlaces = z.output<typeof ComputerPlacesSchema>;

export const ComputerDriveSchema = z.object({
  name: z.string(),
  path: z.string(),
  /** In bytes; absent for a disk that has not answered in a moment. */
  space: z.object({ free: z.number(), total: z.number() }).optional(),
});
export type ComputerDrive = z.output<typeof ComputerDriveSchema>;

/**
 * The person's own folders each system's file manager lists, in its order:
 * the Finder's three on a Mac, and the media folders as well where Explorer
 * and the Linux file managers list those too.
 */
const KNOWN_FOLDERS: [KnownFolder, string][] =
  process.platform === "darwin"
    ? [
        ["desktop", "Desktop"],
        ["documents", "Documents"],
        ["downloads", "Downloads"],
      ]
    : [
        ["desktop", "Desktop"],
        ["documents", "Documents"],
        ["downloads", "Downloads"],
        ["pictures", "Pictures"],
        ["music", "Music"],
        ["videos", "Videos"],
      ];

/** What a cloud service's folder under `~/Library/CloudStorage` is called by the service's own name. */
const CLOUD_STORAGE_NAMES: Record<string, string> = {
  Box: "Box",
  Dropbox: "Dropbox",
  GoogleDrive: "Google Drive",
  OneDrive: "OneDrive",
};

/**
 * Where the computer is entered from: the folder Instrument keeps its own
 * outcomes in, which is where what the app made is looked for and so stands
 * first; then the folders a person keeps things in, and every mounted disk
 * and cloud service. The home folder and the output folder go by their own
 * names, as the file manager calls them.
 *
 * Nothing here reads inside a folder macOS guards: a guarded place is only
 * looked at from outside, so listing the places never asks the person for
 * anything. Opening one is when macOS asks.
 *
 * `outputDir` is the output folder (`outputFolderPath`), `knownFolders`
 * where the system keeps the folders a person keeps things in (each in the
 * home folder by its name where not given), and `driveNames` how File
 * Explorer names the drives (each by its letter where not given).
 */
export async function computerPlaces({
  driveNames,
  knownFolders: known,
  outputDir,
}: {
  driveNames?: WorkspaceConfig["driveNames"] | undefined;
  knownFolders?: WorkspaceConfig["knownFolders"] | undefined;
  outputDir: string;
}): Promise<ComputerPlaces> {
  const home = os.homedir();
  const candidates: ComputerPlace[] = [
    {
      kind: "output",
      name: path.basename(outputDir),
      path: outputDir,
    },
    { kind: "home", name: path.basename(home), path: home },
    ...KNOWN_FOLDERS.map(
      ([key, name]): ComputerPlace => ({
        kind: "folder",
        name,
        path: known?.[key] ?? path.join(home, name),
      }),
    ),
  ];
  const [folders, iCloudDrive, clouds, drives] = await Promise.all([
    present(candidates),
    iCloudDrivePlace(),
    cloudPlaces(home),
    drivePlaces(home, driveNames),
  ]);
  return {
    // A known folder the system points at home itself is home, once.
    favorites: unique(folders, (place) => place.path),
    // The cloud ahead of the disks, iCloud Drive first, as the Finder lists
    // its Locations.
    volumes: [...(iCloudDrive ? [iCloudDrive] : []), ...clouds, ...drives],
  };
}

/** The directory's services that keep a folder in step on a computer, by what the folder is called here. */
const SERVICE_OF_CLOUD_FOLDER = [
  ["Box", "box"],
  ["Dropbox", "dropbox"],
  ["Google Drive", "google-drive"],
  ["iCloud Drive", "icloud"],
  ["OneDrive", "onedrive"],
] as const;

/** The folders cloud services keep in step here, each by its name with the directory's service it is of. */
export async function cloudServiceFolders(): Promise<
  { name: string; path: string; service: string }[]
> {
  const [iCloudDrive, clouds] = await Promise.all([
    iCloudDrivePlace(),
    cloudPlaces(os.homedir()),
  ]);
  return [...(iCloudDrive ? [iCloudDrive] : []), ...clouds].flatMap((place) => {
    // "OneDrive - Contoso" and "Dropbox (Personal)" are each their service's.
    const known = SERVICE_OF_CLOUD_FOLDER.find(
      ([name]) => place.name === name || place.name.startsWith(`${name} `),
    );
    return known
      ? [{ name: place.name, path: place.path, service: known[1] }]
      : [];
  });
}

/** How long the mounts stay still before a change to them is said. */
const VOLUMES_SETTLE_MS = 300;

/**
 * Yields once each time a folder the system mounts disks or cloud folders in
 * changes, until `signal` ends it: `/Volumes` and the file provider's folder
 * on a Mac, the desktop's media folders on Linux, each as it was there when
 * the watch began. Windows has no such folder, and nothing is yielded there.
 * It says much of what changes `computerPlaces`, not all of it.
 */
export async function* volumeChanges(
  signal: AbortSignal,
): AsyncGenerator<true> {
  const home = os.homedir();
  const user = path.basename(home);
  let changed = false;
  let wake: (() => void) | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      changed = true;
      wake?.();
    }, VOLUMES_SETTLE_MS);
  };
  const folders =
    process.platform === "darwin"
      ? ["/Volumes", path.join(home, "Library", "CloudStorage")]
      : process.platform === "linux"
        ? [
            "/media",
            path.join("/media", user),
            "/run/media",
            path.join("/run/media", user),
          ]
        : [];
  const watches = folders.flatMap((folder) => {
    try {
      const watch = fsWatch(folder, heard);
      watch.on("error", () => {
        watch.close();
      });
      return [watch];
    } catch {
      // A folder that is not there has nothing mounted in it yet.
      return [];
    }
  });
  const stop = () => wake?.();
  signal.addEventListener("abort", stop);
  try {
    while (!signal.aborted) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by the change listener while the loop waits
      if (changed) {
        changed = false;
        yield true;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    signal.removeEventListener("abort", stop);
    clearTimeout(settle);
    for (const watch of watches) {
      watch.close();
    }
  }
}

/**
 * The disks the sidebar lists, each with how big it is and how much of it is
 * free: what This PC, the Finder's Computer and GNOME's Other Locations show.
 * A disk that has not answered in a moment is listed without its space.
 */
export async function computerDrives(): Promise<ComputerDrive[]> {
  const drives = await drivePlaces(
    os.homedir(),
    hasWorkspaceConfig() ? getWorkspaceConfig().driveNames : undefined,
  );
  return Promise.all(
    drives.map(async ({ name, path: at }): Promise<ComputerDrive> => {
      const space = await inAMoment(at, spaceOf, checkingSpace);
      return space === UNANSWERED || space === undefined
        ? { name, path: at }
        : { name, path: at, space };
    }),
  );
}

/**
 * How many bytes are free on the disk the folder `at` is on; undefined for a
 * disk that reports no size (some network and virtual ones), cannot be read,
 * or has not answered in a moment.
 */
export async function freeSpaceAt(at: string): Promise<number | undefined> {
  const space = await inAMoment(at, spaceOf, checkingSpace);
  return space === UNANSWERED || space === undefined || space.total === 0
    ? undefined
    : space.free;
}

/** How big the disk at `at` is and how much of it is free, in bytes. */
async function spaceOf(at: string) {
  try {
    const stats = await fs.statfs(at);
    return {
      free: stats.bavail * stats.bsize,
      total: stats.blocks * stats.bsize,
    };
  } catch {
    return undefined;
  }
}

/**
 * iCloud Drive, when the computer has iCloud
 * containers at all. Its own folder is inside what macOS guards, so whether
 * it is there is judged from the containers' folder, which is not.
 */
async function iCloudDrivePlace(): Promise<ComputerPlace | undefined> {
  if (
    process.platform !== "darwin" ||
    !(await isDirectory(iCloudContainersPath()))
  ) {
    return undefined;
  }
  return { kind: "cloud", name: "iCloud Drive", path: iCloudDrivePath() };
}

/**
 * The folders cloud services keep in step: on a Mac, each one the system's
 * file provider keeps under `~/Library/CloudStorage`; on Windows, OneDrive
 * where it says it is; and the folders the older desktop apps put in the
 * home folder everywhere.
 */
async function cloudPlaces(home: string): Promise<ComputerPlace[]> {
  const fromProvider =
    process.platform === "darwin" ? await cloudStoragePlaces(home) : [];
  const fromEnvironment =
    process.platform === "win32"
      ? await usedOneDrives(
          [
            process.env.OneDriveConsumer,
            process.env.OneDriveCommercial,
            process.env.OneDrive,
          ]
            .filter((folder): folder is string => Boolean(folder))
            .map(
              (folder): ComputerPlace => ({
                kind: "cloud",
                name: path.basename(folder),
                path: folder,
              }),
            ),
        )
      : [];
  const inHome: ComputerPlace[] = [
    { kind: "cloud", name: "Dropbox", path: path.join(home, "Dropbox") },
    { kind: "cloud", name: "Box", path: path.join(home, "Box") },
    ...(process.platform === "win32"
      ? [
          {
            kind: "cloud" as const,
            name: "iCloud Drive",
            path: path.join(home, "iCloudDrive"),
          },
        ]
      : []),
  ];
  // The newer apps leave a link in the home folder to where the provider
  // keeps them; the link and its target are one place, listed once.
  const legacy = await Promise.all(
    (await present([...fromEnvironment, ...inHome])).map(async (place) => ({
      place,
      real: await fs.realpath(place.path).catch(() => place.path),
    })),
  );
  const providerPaths = new Set(fromProvider.map((place) => place.path));
  return unique(
    [
      ...fromProvider,
      ...legacy
        .filter(({ real }) => !providerPaths.has(real))
        .map(({ place }) => place),
    ],
    (place) => place.path,
  );
}

/**
 * The file provider's folders, named the way the Finder names them: by the
 * service, and by the account too when one service has two.
 */
async function cloudStoragePlaces(home: string): Promise<ComputerPlace[]> {
  const root = path.join(home, "Library", "CloudStorage");
  let names: string[];
  try {
    names = (await fs.readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const parsed = names.map((name) => {
    const [service = name, ...account] = name.split("-");
    return {
      account: account.join("-"),
      folder: name,
      service: CLOUD_STORAGE_NAMES[service] ?? service,
    };
  });
  return parsed
    .map(
      ({ account, folder, service }): ComputerPlace => ({
        kind: "cloud",
        name:
          account !== "" &&
          parsed.filter((other) => other.service === service).length > 1
            ? `${service} (${account})`
            : service,
        path: path.join(root, folder),
      }),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/**
 * The disks: every volume a Mac mounts, every Windows drive letter with a
 * disk behind it, and on Linux the root and whatever the desktop mounted for
 * the person.
 */
async function drivePlaces(
  home: string,
  driveNames: WorkspaceConfig["driveNames"],
): Promise<ComputerPlace[]> {
  if (process.platform === "darwin") {
    // The boot volume is a link to `/`; the others are themselves.
    const [volumes, hidden] = await Promise.all([
      realFolders("/Volumes"),
      unbrowsableMounts(),
    ]);
    return volumes.filter((volume) => !hidden.has(volume.path));
  }
  if (process.platform === "win32") {
    // A and B are the floppy letters, which a machine with no floppy can
    // still answer for slowly.
    const letters = "CDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    const found = await Promise.all(
      letters.map(async (letter): Promise<ComputerPlace | undefined> => {
        const root = `${letter}:\\`;
        return (await hasDrive(root))
          ? { kind: "drive", name: root, path: root }
          : undefined;
      }),
    );
    const drives = found.filter((drive) => drive !== undefined);
    const names = await windowsDriveNames(
      drives.map((drive) => drive.path),
      driveNames,
    );
    return drives.map((drive) => ({
      ...drive,
      name: names[drive.path] ?? drive.name,
    }));
  }
  const user = path.basename(home);
  const mounted = await Promise.all([
    realFolders(path.join("/media", user)),
    realFolders(path.join("/run/media", user)),
  ]);
  return [
    { kind: "drive", name: "Root", path: path.parse(home).root },
    ...mounted.flat(),
  ];
}

/**
 * Where macOS mounted a volume it asks the Finder not to show, such as the
 * Recovery volume: `mount` lists each with `nobrowse` among its options.
 * Nothing is hidden when `mount` cannot be asked.
 */
async function unbrowsableMounts(): Promise<ReadonlySet<string>> {
  try {
    const { stdout } = await run("/sbin/mount", [], {
      timeout: DRIVE_ANSWER_MS,
    });
    return new Set(
      stdout.split("\n").flatMap((line) => {
        const match = / on (.+) \(([^)]*)\)$/.exec(line);
        return match?.[1] && match[2]?.split(", ").includes("nobrowse")
          ? [match[1]]
          : [];
      }),
    );
  } catch {
    return new Set();
  }
}

/** How long a disk has to answer before it is listed unanswered. */
const DRIVE_ANSWER_MS = 500;

/** What a look at a disk that has not answered in a moment gives back. */
const UNANSWERED = Symbol("unanswered");

/**
 * Each drive root still being looked at, and each mounted volume, so a disk
 * that never answers holds one of the file system's threads however many
 * times the places are asked for, rather than one more each time.
 */
const checkingDrives = new Map<string, Promise<boolean>>();
const checkingVolumes = new Map<string, Promise<string | undefined>>();
const checkingSpace = new Map<
  string,
  Promise<Awaited<ReturnType<typeof spaceOf>>>
>();

/**
 * What `look` finds at `at`, or `UNANSWERED` when it has not finished in a
 * moment. A disk whose file system has stopped answering never finishes, and
 * nothing on either system cancels a read of one, so the look is shared
 * between askings and the places go out without it.
 */
async function inAMoment<T>(
  at: string,
  look: (at: string) => Promise<T>,
  looking: Map<string, Promise<T>>,
): Promise<T | typeof UNANSWERED> {
  let underway = looking.get(at);
  if (!underway) {
    underway = look(at).finally(() => {
      looking.delete(at);
    });
    looking.set(at, underway);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unanswered = new Promise<typeof UNANSWERED>((resolve) => {
    timer = setTimeout(() => {
      resolve(UNANSWERED);
    }, DRIVE_ANSWER_MS);
  });
  try {
    return await Promise.race([underway, unanswered]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether a Windows drive letter has a disk behind it. A letter with nothing
 * behind it says so at once, so one that has not answered in a moment has
 * something there that is slow to: a mapped drive whose server is gone, or a
 * disc spinning up. That one is listed, the way File Explorer lists a
 * mapped drive it cannot reach, and the sidebar does not wait on it.
 */
async function hasDrive(root: string): Promise<boolean> {
  const answer = await inAMoment(root, isDirectory, checkingDrives);
  return answer === UNANSWERED ? true : answer;
}

/**
 * What File Explorer calls each drive at `roots`, by its root, as far as the
 * app has read it from the system by now (`ask`); nothing when the app gives
 * no way to ask or the asking fails, and each drive then goes by its letter.
 */
async function windowsDriveNames(
  roots: string[],
  ask: WorkspaceConfig["driveNames"],
): Promise<Record<string, string>> {
  return (await ask?.(roots).catch(() => undefined)) ?? {};
}

/** Where a mounted disk really is, or nothing when it is not a folder. */
async function mountedAt(at: string): Promise<string | undefined> {
  try {
    const real = await fs.realpath(at);
    return (await isDirectory(real)) ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The folders in a folder, each where it really is, as disks. A disk whose
 * file system has stopped answering never says where it really is, so it is
 * listed where it is mounted, the way the Finder keeps a disk it cannot
 * reach in its sidebar.
 */
async function realFolders(folder: string): Promise<ComputerPlace[]> {
  let names: string[];
  try {
    names = await fs.readdir(folder);
  } catch {
    return [];
  }
  const found = await Promise.all(
    names
      .filter((name) => !name.startsWith("."))
      .map(async (name): Promise<ComputerPlace | undefined> => {
        const at = path.join(folder, name);
        const real = await inAMoment(at, mountedAt, checkingVolumes);
        if (real === UNANSWERED) {
          return { kind: "drive", name, path: at };
        }
        return real === undefined
          ? undefined
          : { kind: "drive", name, path: real };
      }),
  );
  return found.filter((place) => place !== undefined);
}

/**
 * The OneDrive folders with something in them. Windows makes the folder,
 * holding only its `desktop.ini`, before anyone signs in to OneDrive, and
 * lists it in File Explorer either way; one nobody uses is left out.
 */
async function usedOneDrives(
  places: ComputerPlace[],
): Promise<ComputerPlace[]> {
  const used = await Promise.all(
    places.map(async (place) => {
      const names = await fs.readdir(place.path).catch(() => []);
      return names.some((name) => !isSystemClutter(name)) ? place : undefined;
    }),
  );
  return used.filter((place) => place !== undefined);
}

/** The places that are there, in the order given. */
async function present(places: ComputerPlace[]): Promise<ComputerPlace[]> {
  const found = await Promise.all(
    places.map(async (place) =>
      (await isDirectory(place.path)) ? place : undefined,
    ),
  );
  return found.filter((place) => place !== undefined);
}

async function isDirectory(folder: string) {
  try {
    const stats = await fs.stat(folder);
    return stats.isDirectory();
  } catch {
    return false;
  }
}
