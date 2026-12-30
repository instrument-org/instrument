import { realpathSync, statSync } from "node:fs";
import nodePath from "node:path";

import { SYSTEM_DRIVE } from "./disk-root";
import { relativeWithin } from "./path-containment";

/**
 * Whether paths on this machine's disks name the same file whatever their
 * case, which is the default on macOS and Windows: `.INSTRUMENT` opens the
 * `.instrument` dir there. Taken from the platform rather than probed per
 * volume, so a case-sensitive volume on a Mac compares as one that is not,
 * which only ever widens what counts as inside a folder.
 */
const CASE_INSENSITIVE =
  process.platform === "darwin" || process.platform === "win32";

/**
 * Canonical form of a path whose tail may not exist yet: resolve the deepest
 * ancestor that does, then re-attach the segments below it. Every symlink on
 * the existing part is followed, which is what makes the result safe to compare
 * against a mount root. Returns null when resolution fails for any reason other
 * than absence, so the caller can fail closed.
 */
export function canonicalizeThroughMissing(
  hostPath: string,
  realpath: (existing: string) => string = realPathOf,
): null | string {
  const missing: string[] = [];
  let current = hostPath;

  for (;;) {
    try {
      return nodePath.join(realpath(current), ...missing.toReversed());
    } catch (error) {
      if (!isEnoent(error)) {
        return null;
      }
    }

    const parent = nodePath.dirname(current);
    if (parent === current) {
      return null;
    }
    missing.push(nodePath.basename(current));
    current = parent;
  }
}

/**
 * A path with each accented letter as one character (NFC) on macOS, where a
 * disk finds a file by its name composed or decomposed (NFD, a letter and a
 * combining accent), whichever it stores. The path as given elsewhere, where
 * the two are different files.
 */
export function composedPath(hostPath: string): string {
  return process.platform === "darwin" ? hostPath.normalize("NFC") : hostPath;
}

/**
 * Whether a disk finds the path by a second spelling, composed or decomposed
 * ({@link composedPath}).
 */
export function hasTwoSpellings(hostPath: string): boolean {
  return (
    process.platform === "darwin" &&
    hostPath.normalize("NFC") !== hostPath.normalize("NFD")
  );
}

/**
 * A path as two are compared: without case where the disk ignores it, and
 * composed ({@link composedPath}).
 */
export function foldPath(hostPath: string): string {
  const composed = composedPath(hostPath);
  return CASE_INSENSITIVE ? composed.toLowerCase() : composed;
}

/**
 * {@link relativeWithin} for paths in the shell's spelling, with a name
 * composed or decomposed taken as one where the disk does
 * ({@link composedPath}). The part returned keeps the spelling `shellPath`
 * gave it.
 */
export function shellPathWithin(
  root: string,
  shellPath: string,
): null | string {
  const within = relativeWithin(root, shellPath);
  if (within !== null || process.platform !== "darwin") {
    return within;
  }
  const composed = relativeWithin(composedPath(root), composedPath(shellPath));
  return composed === null || composed === "/"
    ? composed
    : `/${shellPath.split("/").slice(root.split("/").length).join("/")}`;
}

/**
 * A path with its names composed or decomposed as the disk stores them on
 * macOS, and nothing else about it changed: a link stays, and so does its
 * case. The path as given where nothing is there, and elsewhere.
 */
export function storedAccents(hostPath: string): string {
  if (!hasTwoSpellings(hostPath)) {
    return hostPath;
  }
  let real: string[];
  try {
    real = realpathSync.native(hostPath).split("/");
  } catch {
    return hostPath;
  }
  // From the end, since a link on the way makes the two differ before it.
  const names = hostPath.split("/");
  for (let back = 1; back <= names.length; back++) {
    const stored = real.at(-back);
    const name = names.at(-back);
    if (
      stored === undefined ||
      name === undefined ||
      foldPath(stored) !== foldPath(name)
    ) {
      break;
    }
    if (composedPath(stored) === composedPath(name)) {
      names[names.length - back] = stored;
    }
  }
  return names.join("/");
}

/**
 * An existing path with every link on it followed, and on Windows with each
 * 8.3 short name (`INSTRU~1`) as the long one, which `realpathSync` leaves as
 * spelled.
 */
function realPathOf(existing: string): string {
  const real = realpathSync(existing);
  return process.platform === "win32" ? withLongNames(real) : real;
}

/**
 * An existing path with no link on it, each short name written out and all
 * else as spelled. `realpathSync.native` alone would also turn a mapped or
 * substituted drive into what it stands for (`Z:\x` into
 * `\\server\share\x`), so only the names below the drive are taken from
 * it. The path as given where the system cannot resolve it, as on some RAM
 * disks, or where the names it answers do not lead back to the same place.
 */
function withLongNames(real: string): string {
  const { root } = nodePath.parse(real);
  const names = real.slice(root.length).split(nodePath.sep).filter(Boolean);
  if (names.length === 0) {
    return real;
  }
  try {
    const opened = realpathSync.native(real);
    const openedNames = opened.split(nodePath.sep).slice(-names.length);
    const long = nodePath.join(
      root,
      ...names.map((name, index) => {
        const openedName = openedNames[index] ?? name;
        return openedName.toLowerCase() === name.toLowerCase()
          ? name
          : openedName;
      }),
    );
    return long === real || realpathSync.native(long) !== opened ? real : long;
  } catch {
    return real;
  }
}

/**
 * The part of `hostPath` under `root` as a root-relative path (`/`
 * for the root itself, `/a/b` below it), or null for a path outside it.
 * Compared as the disk compares names ({@link foldPath}); the part returned
 * keeps the spelling `hostPath` gave it.
 */
export function hostPathWithin(root: string, hostPath: string): null | string {
  const resolved = nodePath.resolve(hostPath);
  const relative = nodePath.relative(
    foldPath(nodePath.resolve(root)),
    foldPath(resolved),
  );
  if (relative === "") {
    return "/";
  }
  if (
    relative === ".." ||
    relative.startsWith(`..${nodePath.sep}`) ||
    nodePath.isAbsolute(relative)
  ) {
    return null;
  }
  // As many segments of the path as it holds below the root, in the path's
  // own spelling rather than the folded one.
  const depth = relative.split(nodePath.sep).length;
  return `/${resolved.split(nodePath.sep).slice(-depth).join("/")}`;
}

/**
 * Asks whether a path is one of `roots` or inside one, answering as
 * `hostPathWithin` does for each, with the roots resolved once for however
 * many paths are asked about.
 */
export function insideAnyOf(
  roots: readonly string[],
): (hostPath: string) => boolean {
  const folders = roots.map((root) => {
    const folder = foldPath(nodePath.resolve(root));
    const prefix = folder.endsWith(nodePath.sep)
      ? folder
      : `${folder}${nodePath.sep}`;
    return { folder, prefix };
  });
  return (hostPath) => {
    const asked = foldPath(nodePath.resolve(hostPath));
    return folders.some(
      ({ folder, prefix }) => asked === folder || asked.startsWith(prefix),
    );
  };
}

/**
 * A path on macOS's Data volume as the rest of the system spells it. The
 * volume is joined to `/` by firmlinks, which `realpath` leaves alone, so
 * `/System/Volumes/Data/Users/sam/.ssh` is `~/.ssh` by another name and has
 * to meet the same rules. Seatbelt matches the path the kernel resolved and
 * needs no help.
 */
export function withoutDataVolume(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== "darwin") {
    return hostPath;
  }
  const match = /^\/System\/Volumes\/Data(?=\/|$)/i.exec(hostPath);
  return match ? hostPath.slice(match[0].length) || "/" : hostPath;
}

/**
 * A path as Windows opens it: each name without the dots and spaces that end
 * it, which Windows drops, so `.instrument.` and `.instrument ` open
 * `.instrument`. A name made only of dots (`..`) is left as it is. Other
 * systems keep those characters, and the path is returned as given there.
 */
export function withoutTrailingDots(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32"
    ? hostPath.replaceAll(/(?<=[^/\\. ])[. ]+(?=[/\\]|$)/g, "")
    : hostPath;
}

/**
 * Whether a path names a file or folder through one of its NTFS streams:
 * on Windows a `:` after the drive is never part of a name, only what
 * separates one from a stream (`.instrument::$INDEX_ALLOCATION` opens the
 * `.instrument` folder). Nothing elsewhere, where `:` is a character a
 * name may hold.
 */
export function namesStream(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return (
    platform === "win32" &&
    hostPath.replace(/^(?:[\\/]{2}[?.][\\/])?(?:[A-Za-z]:)?/, "").includes(":")
  );
}

/**
 * A path as Windows opens it, which can differ from its spelling by more
 * than case: an 8.3 short name (`INSTRU~1`) opens the folder its long name
 * does. The system resolves the deepest part that exists
 * (`realpathSync.native`), and the rest is kept as spelled. The path as given
 * elsewhere, and where the system cannot resolve it.
 */
export function windowsOpenedPath(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== "win32") {
    return hostPath;
  }
  return (
    canonicalizeThroughMissing(hostPath, (existing) =>
      realpathSync.native(existing),
    ) ?? hostPath
  );
}

/**
 * A path without the backslashes a shell escapes characters with, which a
 * word expanded wrongly can leave in it (`Instrument Preview \(x\)` for
 * `Instrument Preview (x)`). Windows keeps them, as they separate its
 * folders there.
 */
export function withoutShellEscapes(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32" ? hostPath : hostPath.replaceAll(/\\(.)/gs, "$1");
}

/**
 * Where a path really is, as the rules compare paths: absolute, every link
 * on the way followed (through a tail that does not exist yet), on macOS off
 * the Data volume, and on Windows with short names written out and without
 * the dots and spaces that end a name. The path as given, made absolute,
 * where it cannot be resolved, which is also where the system cannot follow
 * it.
 */
export function realHostPath(hostPath: string): string {
  const resolved = nodePath.resolve(hostPath);
  return withoutTrailingDots(
    withoutDataVolume(canonicalizeThroughMissing(resolved) ?? resolved),
  );
}

/**
 * Where a path really is, as `realHostPath` answers it, with a mapped or
 * substituted Windows drive as the folder it stands for.
 */
export function openedHostPath(hostPath: string): string {
  return windowsOpenedPath(realHostPath(hostPath));
}

/**
 * Spells a path through the Windows drive or share `folder` is on: with `T:`
 * mapped to a share of this computer's `C:\Users`, `C:\Users\sam\x` is
 * `T:\sam\x` for any folder on `T:`. Windows answers such a drive as
 * `\\localhost\Users` and never as the folder shared, so no spelling says
 * the two are one. The disk does, by the id it gives each folder, which a
 * share passes on. Undefined for a path not in `folder` or a folder above
 * it, for a folder on the disk Windows runs from, and off Windows.
 *
 * `folder` is given where it really is (`realHostPath`). Each folder from it
 * up is looked at once, over the network where it is there, and only once
 * the system has answered for `folder` itself.
 */
export function throughDriveOf(
  folder: string,
): (hostPath: string) => string | undefined {
  if (process.platform !== "win32" || !isDriveForElsewhere(folder)) {
    return () => undefined;
  }
  const holders = new Map<string, string>();
  for (const holder of upFrom(folder)) {
    const id = folderId(holder);
    if (id !== undefined) {
      holders.set(id, holder);
    }
  }
  return (hostPath) => {
    const target = realHostPath(hostPath);
    for (const at of upFrom(target)) {
      const id = folderId(at);
      const holder = id === undefined ? undefined : holders.get(id);
      if (holder !== undefined) {
        return nodePath.join(holder, nodePath.relative(at, target));
      }
    }
    return undefined;
  };
}

/** Whether a real path is on a share, or on a mapped or substituted drive. */
function isDriveForElsewhere(real: string): boolean {
  const { root } = nodePath.parse(real);
  if (
    root.slice(0, 2).toUpperCase() === SYSTEM_DRIVE.slice(0, 2).toUpperCase()
  ) {
    return false;
  }
  try {
    const opened = nodePath.parse(realpathSync.native(real)).root;
    return (
      opened.startsWith("\\\\") || opened.toLowerCase() !== root.toLowerCase()
    );
  } catch {
    return false;
  }
}

/** A path and every folder above it, deepest first. */
function* upFrom(hostPath: string): Generator<string> {
  for (let at = hostPath; ; at = nodePath.dirname(at)) {
    yield at;
    if (at === nodePath.dirname(at)) {
      return;
    }
  }
}

/** The id a disk gives a folder, with the disk's own; undefined where it gives none. */
function folderId(folder: string): string | undefined {
  try {
    const { dev, ino } = statSync(folder, { bigint: true });
    return ino === 0n ? undefined : `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

function isEnoent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * A directory's real location: undefined where it does not exist, and null
 * where it exists and cannot be resolved, which a containment check reads as
 * unverifiable.
 */
export function realRoot(hostRoot: string): null | string | undefined {
  try {
    return realPathOf(hostRoot);
  } catch (error) {
    return isEnoent(error) ? undefined : null;
  }
}
