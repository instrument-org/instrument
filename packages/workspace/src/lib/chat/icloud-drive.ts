import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

import { pathIsWithin } from "../path-is-within";
import { getWorkspaceConfig } from "../workspace-config";

const execFileAsync = promisify(execFile);

/** Where every app's iCloud container lives, iCloud Drive's own among them. */
export function iCloudContainersPath(): string {
  return path.join(os.homedir(), "Library", "Mobile Documents");
}

/** The folder the Finder calls iCloud Drive. */
export function iCloudDrivePath(): string {
  return path.join(iCloudContainersPath(), "com~apple~CloudDocs");
}

const ICloudAppFoldersSchema = z.object({
  /**
   * Whether macOS let this app read the apps' containers, which takes the
   * iCloud Drive permission. Refused, there are no folders to show.
   */
  access: z.enum(["granted", "refused"]),
  folders: z.object({ name: z.string(), path: z.string() }).array(),
});
export type ICloudAppFolders = z.output<typeof ICloudAppFoldersSchema>;

/**
 * How long a granted answer about the app folders stands. A listing of
 * iCloud Drive is asked for again on the clock, and an app's folder arrives
 * rarely. A refusal is never kept: it comes back at once, and the next read
 * after the person allows access is the one that has to show the folders.
 */
const APP_FOLDERS_TTL_MS = 30_000;
let appFolders:
  | { answer: Promise<ICloudAppFolders>; at: number; binPath?: string }
  | undefined;
/** The last granted answer, kept past its time so a name can be read off it without asking the helper again. */
let lastGranted: ICloudAppFolders | undefined;

/**
 * The app folders the Finder shows at the top of iCloud Drive (Pages,
 * Obsidian, Shortcuts), each at the Documents folder in the app's own
 * container. Only the Mac helper can say which containers are shown and what
 * the app is called; without it there are none. Where the iCloud Drive
 * permission has not been answered, the helper's read is what brings up the
 * macOS prompt, and it is refused while the prompt is up.
 */
export function iCloudAppFolders(): Promise<ICloudAppFolders> {
  const binPath =
    process.platform === "darwin"
      ? getWorkspaceConfig().macHelperBinPath
      : undefined;
  if (
    appFolders &&
    appFolders.binPath === binPath &&
    Date.now() - appFolders.at < APP_FOLDERS_TTL_MS
  ) {
    return appFolders.answer;
  }
  const answer: Promise<ICloudAppFolders> =
    binPath === undefined
      ? Promise.resolve({ access: "granted", folders: [] })
      : execFileAsync(binPath, ["icloud-folders"]).then(
          ({ stdout }) => ICloudAppFoldersSchema.parse(JSON.parse(stdout)),
          (): ICloudAppFolders => ({ access: "granted", folders: [] }),
        );
  appFolders = {
    answer,
    at: Date.now(),
    ...(binPath === undefined ? {} : { binPath }),
  };
  void answer.then((answered) => {
    if (answered.access === "granted") {
      lastGranted = answered;
    } else if (appFolders?.answer === answer) {
      appFolders = undefined;
    }
  });
  return answer;
}

/**
 * The folder on disk a path under iCloud Drive names. An app folder is shown
 * at the top of iCloud Drive by its app's name but lives in the app's own
 * container, so `iCloud Drive/Obsidian/Vault` is read from that container's
 * Documents folder. A name iCloud Drive itself holds wins, as it does in the
 * Finder; any other path is itself.
 */
export async function resolveICloudPath(
  hostPath: string,
  isPresent: (folder: string) => Promise<boolean>,
): Promise<string> {
  const drive = iCloudDrivePath();
  if (process.platform !== "darwin" || !pathIsWithin(hostPath, drive)) {
    return hostPath;
  }
  const [first, ...rest] = path.relative(drive, hostPath).split(path.sep);
  if (!first || (await isPresent(path.join(drive, first)))) {
    return hostPath;
  }
  const app = (await iCloudAppFolders()).folders.find(
    (folder) => folder.name === first,
  );
  return app ? path.join(app.path, ...rest) : hostPath;
}

type ICloudApp = { name: string; path: string };

/** What each container is called, once looked up: the lookup is the same for as long as the app runs. */
const appNames = new Map<string, Promise<string>>();

/**
 * The app whose iCloud container `hostPath` is in or is, by the name the
 * Finder shows it under at the top of iCloud Drive, with the container's own
 * folder. Nothing for a path outside the containers, or in iCloud Drive's own.
 *
 * Nothing here reads inside the containers' folder, which macOS guards, so
 * asking never brings up a prompt: the name comes from the Finder's list when
 * the helper has already read it, then from the installed app Spotlight
 * finds by the container's id, then from the id's own last word.
 */
export async function iCloudAppOf(
  hostPath: string,
): Promise<ICloudApp | undefined> {
  const containers = iCloudContainersPath();
  if (
    process.platform !== "darwin" ||
    !pathIsWithin(hostPath, containers) ||
    pathIsWithin(hostPath, iCloudDrivePath())
  ) {
    return undefined;
  }
  const [container] = path.relative(containers, hostPath).split(path.sep);
  if (!container) {
    return undefined;
  }
  const containerPath = path.join(containers, container);
  let name = appNames.get(container);
  if (!name) {
    name = appNameOf(container);
    appNames.set(container, name);
  }
  const listed = lastGranted?.folders.find(
    (folder) => path.dirname(folder.path) === containerPath,
  );
  return { name: listed?.name ?? (await name), path: containerPath };
}

/**
 * The name of the app a container belongs to. Its folder is the app's id with
 * `~` for each dot, after `iCloud` or the developer's team: `iCloud~md~obsidian`
 * is `md.obsidian`. An app's own id often runs on past its container's
 * (`com.example.Recorder-for-iOS`), so any app whose id starts with it counts.
 */
async function appNameOf(container: string): Promise<string> {
  const id = container
    .replace(/^(iCloud|[A-Z0-9]{10})~/, "")
    .replaceAll("~", ".")
    .replaceAll('"', "");
  try {
    const { stdout } = await execFileAsync(
      "/usr/bin/mdfind",
      [
        `kMDItemContentType == "com.apple.application-bundle" && kMDItemCFBundleIdentifier == "${id}*"c`,
      ],
      { timeout: 3000 },
    );
    // An app inside another app's bundle is a part of it, not the app.
    const app = stdout
      .split("\n")
      .find(
        (line) => line.endsWith(".app") && !line.slice(0, -4).includes(".app/"),
      );
    if (app) {
      return path.basename(app, ".app");
    }
  } catch {
    // Without Spotlight the id says what it can.
  }
  return nameFromId(id);
}

/** Words an id ends on that name a platform rather than the app: `app.example.ios`. */
const PLATFORM_WORDS = new Set([
  "app",
  "ios",
  "ipad",
  "iphone",
  "mac",
  "macos",
  "mobile",
]);

/**
 * An app's id's last word that is not a platform's, as a name:
 * `just-press-record` reads Just Press Record, and a word with capitals stays
 * as it is.
 */
function nameFromId(id: string): string {
  const words = id.split(".");
  const last =
    words.findLast((word) => !PLATFORM_WORDS.has(word.toLowerCase())) ??
    words.at(-1) ??
    id;
  return last === last.toLowerCase()
    ? last
        .split(/[-_]/)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ")
    : last;
}
