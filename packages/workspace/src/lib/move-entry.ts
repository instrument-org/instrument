import childProcess from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** How many times a rename is tried on Windows, 100ms apart. */
const RENAME_ATTEMPTS = 10;

/**
 * What an entry renamed aside to be deleted is called after its own name,
 * before the process and time that make it unique (`setAsideSync`).
 */
export const ASIDE_INFIX = ".moved-";

/**
 * What a copy being made across volumes is called after the name it is
 * renamed to once whole, before the process that makes it.
 */
const PARTIAL_INFIX = ".partial-";

/**
 * A name nothing in `dir` holds: the one asked for, or it numbered before its
 * extension (`a.png`, then `a-2.png`), as every other name a person reads is
 * made free.
 */
export function freeEntryName(dir: string, name: string): string {
  const extension = path.extname(name);
  const stem = name.slice(0, name.length - extension.length);
  let candidate = name;
  for (let suffix = 2; entryExists(path.join(dir, candidate)); suffix += 1) {
    candidate = `${stem}-${suffix.toString()}${extension}`;
  }
  return candidate;
}

/**
 * Moves a file or folder to a place that is free: renamed where both are on
 * one volume, and otherwise copied as {@link placeEntrySync} copies it, and
 * the original then renamed aside and deleted (`setAsideSync`), so neither a
 * copy cut short nor an original deleted part-way is ever found under its
 * own name. A delete that fails leaves only the aside, which nothing reads.
 * Throws when a copy or rename fails, leaving `from` where it was or `to`
 * whole. Synchronous, for the migrations that run before anything opens
 * what they move.
 */
export function moveEntrySync(
  from: string,
  to: string,
  onLinkLeft?: LinkLeft,
): void {
  if (placeEntrySync(from, to, undefined, onLinkLeft) === "copied") {
    const aside = setAsideSync(from);
    try {
      removeEntrySync(aside);
    } catch {
      // Under a name nothing opens: left for good rather than read.
    }
  }
}

/**
 * Puts a file or folder at a place that is free: renamed where both are on
 * one volume, and otherwise copied as {@link copyEntrySync} copies it to a
 * sibling of `to` (`<to>.partial-<pid>`) and renamed into place once whole,
 * so a copy cut short is never taken for a finished one. A partial copy an
 * earlier run left beside `to`, from whichever process, goes first: `from` is
 * still whole, so it was only ever a copy of it. `beforeRename` runs on the
 * whole copy before it takes its place, and `onLinkLeft` hears of each link
 * the copy left out. Answers which it did: a copy leaves `from` where it
 * was, for the caller to remove. Throws when a step fails, leaving `from`
 * where it was and `to` free but for a partial copy.
 */
export function placeEntrySync(
  from: string,
  to: string,
  beforeRename?: (copy: string) => void,
  onLinkLeft?: LinkLeft,
): "copied" | "renamed" {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  for (const partial of partialCopiesOf(to)) {
    removeEntrySync(partial);
  }
  try {
    renameRetrying(from, to);
    return "renamed";
  } catch (error) {
    if (!isErrorCode(error, "EXDEV")) {
      throw error;
    }
  }
  const partial = `${to}${PARTIAL_INFIX}${process.pid.toString()}`;
  copyEntrySync(from, partial, onLinkLeft);
  beforeRename?.(partial);
  renameRetrying(partial, to);
  return "copied";
}

/**
 * Copies a file or folder to a free place, links as links and timestamps
 * kept. On macOS through `ditto`, which also carries what Node's copies leave
 * behind: extended attributes (Finder tags, where a download came from),
 * resource forks and ACLs. ditto follows a link given as the whole entry, so
 * that one is copied as {@link copyTreeSync} copies it, as is everything on
 * other systems. So is a folder with a socket or a pipe in it: ditto fails on
 * a socket and waits forever on a pipe nothing writes to.
 *
 * A ditto copy is counted against the original before it returns, and one
 * with fewer entries throws: where the place copied to folds case and the
 * original does not, ditto writes two names that differ only by case into
 * one file and reports success, and the caller deletes the original next.
 */
export function copyEntrySync(
  from: string,
  to: string,
  onLinkLeft?: LinkLeft,
): void {
  if (process.platform === "darwin" && !fs.lstatSync(from).isSymbolicLink()) {
    const original = surveySync(from);
    if (!original.special) {
      childProcess.execFileSync(DITTO_PATH, [from, to], {
        stdio: ["ignore", "ignore", "pipe"],
      });
      const copied = surveySync(to);
      if (copied.entries < original.entries) {
        throw new Error(
          `The copy of ${from} at ${to} has ${copied.entries.toString()} of its ${original.entries.toString()} files and folders`,
        );
      }
      return;
    }
  }
  copyTreeSync(from, to, onLinkLeft);
}

const DITTO_PATH = "/usr/bin/ditto";

/**
 * How many files, folders and links are at and under `entry`, and whether a
 * socket or a pipe is among them. The `._` files ditto writes beside a file
 * where the disk keeps no extended attributes are not counted, on either
 * side of a copy.
 */
function surveySync(entry: string): { entries: number; special: boolean } {
  let entries = 1;
  let special = false;
  const stats = fs.lstatSync(entry);
  if (stats.isFIFO() || stats.isSocket()) {
    return { entries: 0, special: true };
  }
  if (stats.isDirectory()) {
    // oxlint-disable-next-line studio/no-sync-content-read -- a move runs before anything opens what it moves, so it stays synchronous like the rest of this module
    for (const name of fs.readdirSync(entry)) {
      if (name.startsWith("._")) {
        continue;
      }
      const within = surveySync(path.join(entry, name));
      entries += within.entries;
      special ||= within.special;
    }
  }
  return { entries, special };
}

/** Told of a link a copy could not make at `to`, which it left out. */
type LinkLeft = (link: string, error: unknown) => void;

/**
 * Copies a file or folder entry by entry, never through a link: a link,
 * a Windows junction included, is made again as a link to the same place,
 * whether or not anything is there. Where the place copied to cannot hold
 * that link (a junction on a network share, a symbolic link on Windows
 * without the right to make one), it is left out and named to `onLinkLeft`,
 * since what a link points to is never in the folder copied. Files and
 * folders keep their timestamps where the place allows it. Throws a
 * JavaScript error when a file or folder cannot be read or written.
 *
 * `fs.cpSync` is not used: its native copy follows a junction as a folder
 * and ends the whole process, with no error to catch, on one it cannot
 * open or on a folder it cannot read.
 */
export function copyTreeSync(
  from: string,
  to: string,
  onLinkLeft?: LinkLeft,
): void {
  const stats = fs.lstatSync(from);
  if (stats.isSymbolicLink()) {
    copyLinkSync(from, to, onLinkLeft);
    return;
  }
  if (stats.isDirectory()) {
    fs.mkdirSync(to);
    // oxlint-disable-next-line studio/no-sync-content-read -- a move runs before anything opens what it moves, so it stays synchronous like the rest of this module
    for (const name of fs.readdirSync(from)) {
      copyTreeSync(path.join(from, name), path.join(to, name), onLinkLeft);
    }
  } else if (stats.isFile()) {
    // oxlint-disable-next-line studio/no-sync-content-read -- a move runs before anything opens what it moves, so it stays synchronous like the rest of this module
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  } else {
    // A socket or a pipe is a program's, gone with it.
    return;
  }
  try {
    fs.utimesSync(to, stats.atime, stats.mtime);
  } catch {
    // A place that keeps no times of its own still has the whole copy.
  }
}

function copyLinkSync(from: string, to: string, onLinkLeft?: LinkLeft) {
  const target = fs.readlinkSync(from);
  // Windows makes a link to a folder and one to a file differently, and a
  // junction, unlike a symbolic link, needs no special right, though only
  // on a local disk. A link to nothing is most often a junction a package
  // manager made.
  const kinds: (fs.symlink.Type | undefined)[] =
    process.platform !== "win32"
      ? [undefined]
      : (statOrUndefined(from)?.isDirectory() ?? true)
        ? ["junction", "dir"]
        : ["file"];
  let failure: unknown;
  for (const kind of kinds) {
    try {
      fs.symlinkSync(target, to, kind);
      return;
    } catch (error) {
      failure = error;
      removeIfEmptySync(to);
    }
  }
  onLinkLeft?.(from, failure);
}

function statOrUndefined(entry: string): fs.Stats | undefined {
  try {
    return fs.statSync(entry);
  } catch {
    return undefined;
  }
}

/**
 * Deletes the partial copies {@link placeEntrySync} left beside `to`, for a
 * caller that will not place `to` again. Throws as `removeEntrySync` does.
 */
export function removePartialCopiesSync(to: string): void {
  for (const partial of partialCopiesOf(to)) {
    removeEntrySync(partial);
  }
}

/** The partial copies {@link placeEntrySync} left beside `to`, by any process. */
function partialCopiesOf(to: string): string[] {
  const prefix = `${path.basename(to)}${PARTIAL_INFIX}`;
  try {
    return fs
      .readdirSync(path.dirname(to))
      .filter(
        (name) =>
          name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)),
      )
      .map((name) => path.join(path.dirname(to), name));
  } catch {
    return [];
  }
}

/**
 * Renames an entry aside beside itself, on its own volume, which is one
 * step: `<name>.moved-<pid>-<time>`, a name nothing opens. Answers where it
 * went. The first half of deleting something whose delete may stop
 * part-way, so what is left is never found under its own name.
 */
export function setAsideSync(entry: string): string {
  const aside = `${entry}${ASIDE_INFIX}${process.pid.toString()}-${Date.now().toString()}`;
  renameRetrying(entry, aside);
  return aside;
}

/** The entries `setAsideSync` left beside `entry`, by their whole paths. */
export function asidesOf(entry: string): string[] {
  const prefix = `${path.basename(entry)}${ASIDE_INFIX}`;
  try {
    return fs
      .readdirSync(path.dirname(entry))
      .filter((name) => name.startsWith(prefix))
      .map((name) => path.join(path.dirname(entry), name));
  } catch {
    return [];
  }
}

/**
 * Deletes a file or folder. A link is unlinked, never followed, so what it
 * points to is left as it is; a folder goes with everything in it, retried
 * for a moment where Windows holds a file open. Nothing there is nothing to
 * do. Throws when the delete fails, which may leave part of a folder.
 */
export function removeEntrySync(entry: string): void {
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(entry);
  } catch {
    return;
  }
  if (stats.isDirectory()) {
    if (process.platform === "win32") {
      unlinkLinksWithinSync(entry);
    }
    // oxlint-disable-next-line studio/no-junction-following-fs -- on Windows the links under it are unlinked above, so this walks none; elsewhere it takes a link for a link
    fs.rmSync(entry, { force: true, maxRetries: 3, recursive: true });
  } else {
    fs.unlinkSync(entry);
  }
}

/**
 * Unlinks every link under a folder, never following one. On Windows,
 * Node's own recursive delete walks into a junction as a folder, deleting
 * what it points to, and stops at a junction to nothing as if the delete
 * were done.
 */
function unlinkLinksWithinSync(dir: string): void {
  // oxlint-disable-next-line studio/no-sync-content-read -- a move runs before anything opens what it moves, so it stays synchronous like the rest of this module
  for (const name of fs.readdirSync(dir)) {
    const entry = path.join(dir, name);
    const stats = fs.lstatSync(entry);
    if (stats.isSymbolicLink()) {
      fs.unlinkSync(entry);
    } else if (stats.isDirectory()) {
      unlinkLinksWithinSync(entry);
    }
  }
}

/**
 * `from` to `to` as {@link moveEntrySync} moves it, or where `to` is a folder
 * already, each entry of `from` into it the same way, and `from` removed once
 * it is empty. An entry whose place is taken by anything but a folder to
 * merge into is left where it was and named to `onLeft`, and `onLinkLeft`
 * hears of each link a copy left out. Returns whether it moved anything. Throws as `moveEntrySync` does, leaving what it had not
 * reached yet where it was.
 */
export function mergeEntrySync(
  from: string,
  to: string,
  onLeft: (from: string, to: string) => void,
  onLinkLeft?: LinkLeft,
): boolean {
  if (!entryExists(to)) {
    moveEntrySync(from, to, onLinkLeft);
    return true;
  }
  if (!isDirectorySync(from) || !isDirectorySync(to)) {
    onLeft(from, to);
    return false;
  }
  let moved = false;
  for (const name of fs.readdirSync(from)) {
    moved =
      mergeEntrySync(
        path.join(from, name),
        path.join(to, name),
        onLeft,
        onLinkLeft,
      ) || moved;
  }
  removeIfEmptySync(from);
  return moved;
}

/** Whether a path names a folder itself, never a link to one. */
export function isDirectorySync(entry: string): boolean {
  try {
    return fs.lstatSync(entry).isDirectory();
  } catch {
    return false;
  }
}

/** Removes a folder that holds nothing; anything else stays as it is. */
export function removeIfEmptySync(dir: string): void {
  try {
    if (fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  } catch {
    // Not there, or not empty: either way it stays as it is.
  }
}

/**
 * A rename, tried again for a moment on Windows, where a file another program
 * has open (an antivirus scan, the search indexer) refuses one until it lets
 * go.
 */
function renameRetrying(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (
        process.platform !== "win32" ||
        attempt >= RENAME_ATTEMPTS ||
        !["EACCES", "EBUSY", "EPERM"].some((code) => isErrorCode(error, code))
      ) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/** Whether a path names anything, a link to nothing included. */
export function entryExists(entry: string): boolean {
  try {
    fs.lstatSync(entry);
    return true;
  } catch {
    return false;
  }
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
