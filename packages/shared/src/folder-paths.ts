/**
 * How a host path becomes words a person recognizes.
 *
 * Shared because both sides render the same folder: the renderer draws it in
 * the composer and the transcript, and the workspace names it for the model and
 * for a task's title. Two implementations of this drifted apart once already,
 * over whether a trailing separator counts as a segment.
 *
 * Pure, with no `node:path`: the renderer reaches this, and a stored path
 * outlives the machine that produced it (an imported task, a shared
 * transcript), so both platforms' separators are handled rather than the host's.
 */

/**
 * A path the way it reads on screen: in the home folder, from that folder's own
 * name (`sam/Documents`), which is what the file manager calls it on every
 * platform; in a cloud service's folder, from the service (`iCloud Drive/Taxes`);
 * anywhere else, as it is. Keeps the separators it was given.
 *
 * For the screen only: what reaches the model names a folder from its path
 * alone ({@link shownName}), the same on every computer.
 */
export function displayHostPath(
  filePath: string,
  homeDir: string | undefined,
): string {
  const cloud = cloudFolderOf(filePath);
  if (cloud) {
    return [...cloud.trail, ...cloud.below].join("/");
  }
  const names = namesFromHome(filePath, homeDir);
  const separator =
    splitsOnBackslash(filePath, homeDir) && filePath.includes("\\")
      ? "\\"
      : "/";
  return names ? names.join(separator) : filePath;
}

/**
 * `~` and `~/x` written out against the home directory, and `~\x` where home
 * is a Windows path; any other path as given.
 */
export function expandHomePath(
  filePath: string,
  homeDir: string | undefined,
): string {
  if (!homeDir || !/^~(?:[/\\]|$)/.test(filePath)) {
    return filePath;
  }
  const windows = isWindowsPath(homeDir);
  if (filePath.startsWith("~\\") && !windows) {
    return filePath;
  }
  const separator = windows && homeDir.includes("\\") ? "\\" : "/";
  const below = filePath
    .slice(2)
    .split(windows ? /[/\\]/ : "/")
    .filter(Boolean);
  return [homeDir.replace(windows ? /[/\\]+$/ : /\/+$/, ""), ...below].join(
    separator,
  );
}

/**
 * What a file or folder is called wherever a person reads it: its own name,
 * never any name we assigned it. A folder a Mac keeps for a cloud service goes
 * by the name the Finder shows ({@link cloudFolderOf}).
 */
export function shownName(filePath: string): string {
  return namesShown(filePath).at(-1) ?? filePath;
}

/**
 * The last name along a path as the disk has it, to join, compare or select
 * by. Never for the screen, which `studio/shown-name` holds to
 * {@link shownName}: a cloud folder's is `com~apple~CloudDocs`.
 */
export function nameOnDisk(filePath: string): string {
  return namesAlong(filePath).at(-1) ?? filePath;
}

/** An app's iCloud folder's name, the app's id after `iCloud`, `com~apple` or its developer's team, `~` for each dot. */
const ICLOUD_CONTAINER = /^(?:iCloud|com~apple|[A-Z0-9]{10})~(.+)$/;

/** What a service's folder under `~/Library/CloudStorage` starts with, where that is not its name. */
const CLOUD_STORAGE_NAMES = new Map([["GoogleDrive", "Google Drive"]]);

/** The service and account a folder under `~/Library/CloudStorage` is for: `GoogleDrive-sam@example.com`. */
export function cloudStorageFolder(folderName: string): {
  account: string;
  service: string;
} {
  const [service = folderName, ...account] = folderName.split("-");
  return {
    account: account.join("-"),
    service: CLOUD_STORAGE_NAMES.get(service) ?? service,
  };
}

/**
 * The cloud folder a path on a Mac is or is in, by the name the Finder shows
 * in place of the one on disk: iCloud Drive itself, an app's folder in it (its
 * container, or the Documents folder in there), or a service's folder under
 * `~/Library/CloudStorage`. `trail` is the names that lead to it on screen and
 * `below` the names under it. Read from the path alone, so an app is named by
 * its id's last word. Undefined for any other path.
 */
export function cloudFolderOf(
  filePath: string,
):
  | { below: string[]; name: string; path: string; trail: string[] }
  | undefined {
  const names = filePath.split("/");
  // Anyone's home folder: a chat shows other computers' paths too.
  const home =
    names[0] === "~" ? 1 : names[0] === "" && names[1] === "Users" ? 3 : 0;
  const [library, kind, own, ...rest] = names.slice(home);
  if (
    home === 0 ||
    library !== "Library" ||
    (kind !== "Mobile Documents" && kind !== "CloudStorage") ||
    !own
  ) {
    return undefined;
  }
  const folder = names.slice(0, home + 3).join("/");
  const below = rest.filter(Boolean);
  if (kind === "CloudStorage") {
    const { service } = cloudStorageFolder(own);
    return { below, name: service, path: folder, trail: [service] };
  }
  if (own === "com~apple~CloudDocs") {
    return { below, name: ICLOUD_DRIVE, path: folder, trail: [ICLOUD_DRIVE] };
  }
  const id = ICLOUD_CONTAINER.exec(own)?.[1];
  if (id === undefined) {
    return undefined;
  }
  const name = appNameFromId(id.replaceAll("~", "."));
  const inDocuments = below[0] === "Documents";
  return {
    below: inDocuments ? below.slice(1) : below,
    name,
    path: inDocuments ? `${folder}/Documents` : folder,
    trail: [ICLOUD_DRIVE, name],
  };
}

const ICLOUD_DRIVE = "iCloud Drive";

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
export function appNameFromId(id: string): string {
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

/** Whether a path is the home directory itself, spelled either way. */
export function isHomeDir(
  filePath: string,
  homeDir: string | undefined,
): boolean {
  if (!homeDir) {
    return false;
  }
  const normalizedHome = normalizeForCompare(homeDir);
  return (
    normalizedHome !== "" && normalizeForCompare(filePath) === normalizedHome
  );
}

/**
 * The names along a path from the home folder down, the home folder called by
 * its own name, for a path in it: spelled out, or from `~`. Undefined for a
 * path outside home, and for any path given without a home directory.
 *
 * Matched the way {@link shortenHomePath} matches, so either platform's
 * separators shorten against a home directory spelled either way.
 */
export function namesFromHome(
  filePath: string,
  homeDir: string | undefined,
): string[] | undefined {
  if (!homeDir) {
    return undefined;
  }
  const normalizedHome = normalizeForCompare(homeDir);
  const normalizedPath = normalizeForCompare(filePath, homeDir);
  if (normalizedHome === "") {
    return undefined;
  }
  const below =
    normalizedPath === "~" || normalizedPath.startsWith("~/")
      ? normalizedPath.slice(1)
      : normalizedPath === normalizedHome ||
          normalizedPath.startsWith(`${normalizedHome}/`)
        ? normalizedPath.slice(normalizedHome.length)
        : undefined;
  return below === undefined
    ? undefined
    : [shownName(homeDir), ...below.split("/").filter(Boolean)];
}

/** The folder one level up, or undefined at a filesystem root. */
export function parentSegmentFromPath(folderPath: string): string | undefined {
  const segments = namesShown(folderPath);
  return segments.length >= 2 ? segments.at(-2) : undefined;
}

/**
 * A path under the user's home directory, spelled with `~`. Anything outside
 * home, and any path given without a home directory, is returned unchanged.
 *
 * Matching is separator-insensitive so a Windows path shortens against a home
 * directory spelled either way, and it stops at a separator so a sibling
 * directory sharing a prefix (`/Users/samantha` next to `/Users/sam`) is not
 * mistaken for a child. The result keeps the separators it was given, so a list
 * mixing paths inside and outside home does not mix `\` with `/`.
 */
export function shortenHomePath(
  filePath: string,
  homeDir: string | undefined,
): string {
  if (!homeDir) {
    return filePath;
  }
  const normalizedHome = normalizeForCompare(homeDir);
  const normalizedPath = normalizeForCompare(filePath);
  if (normalizedHome === "") {
    return filePath;
  }
  if (normalizedPath === normalizedHome) {
    return "~";
  }
  if (!normalizedPath.startsWith(`${normalizedHome}/`)) {
    return filePath;
  }
  return `~${filePath.slice(normalizedHome.length)}`;
}

/**
 * A path the way a person could type it back: from `~` in the home folder on
 * a Mac or Linux ({@link shortenHomePath}), and as it is anywhere else and on
 * Windows, whose file manager has no `~`. For a path shown to be copied or
 * looked up rather than read as names, like where the Instrument folder is.
 */
export function typedHostPath(
  filePath: string,
  homeDir: string | undefined,
): string {
  return isWindowsPath(filePath)
    ? filePath
    : shortenHomePath(filePath, homeDir);
}

/**
 * Whether a path is spelled the Windows way, from a drive (`C:\`) or a
 * network share (`\\server\share`). Only there is a backslash a separator;
 * on a Mac or Linux it is a character a name can hold.
 */
export function isWindowsPath(hostPath: string): boolean {
  return /^(?:[A-Za-z]:(?:[/\\]|$)|\\\\)/.test(hostPath);
}

/**
 * Whether a backslash separates names in a path: one spelled the Windows way,
 * or one written from `~` against a home directory that is.
 */
function splitsOnBackslash(filePath: string, homeDir?: string): boolean {
  return (
    isWindowsPath(filePath) ||
    (/^~(?:[/\\]|$)/.test(filePath) &&
      homeDir !== undefined &&
      isWindowsPath(homeDir))
  );
}

/** Every name along a path as a person sees them, from the cloud folder it is in where it is in one. */
function namesShown(filePath: string): string[] {
  const cloud = cloudFolderOf(filePath);
  return cloud ? [...cloud.trail, ...cloud.below] : namesAlong(filePath);
}

/** Every name along a path, in order. */
function namesAlong(filePath: string): string[] {
  return filePath
    .split(
      isWindowsPath(filePath) || filePath.startsWith("~\\") ? /[/\\]/ : "/",
    )
    .filter(Boolean);
}

/**
 * A path with its separators as `/`, none trailing and its drive letter in
 * capitals, which Windows reads either way, to compare by.
 */
function normalizeForCompare(value: string, homeDir?: string): string {
  return (
    splitsOnBackslash(value, homeDir) ? value.replaceAll("\\", "/") : value
  )
    .replace(/\/+$/, "")
    .replace(/^[a-z]:(?=\/|$)/, (drive) => drive.toUpperCase());
}
