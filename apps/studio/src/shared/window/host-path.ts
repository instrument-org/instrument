import { isWindowsPath } from "@instrument-org/shared";

/** The folder a path on the computer sits in. */
export function folderOf(hostPath: string) {
  const separator = separatorOf(hostPath);
  const at = hostPath.lastIndexOf(separator);
  return at <= 0 ? separator : hostPath.slice(0, at);
}

/**
 * The folder a folder sits in, or null at the top of a disk (`/`, `C:\`) or
 * of a network share (`\\server\share`), which nothing is above. A Windows
 * drive's top keeps its backslash, as the drive is written.
 */
export function parentFolderOf(hostPath: string): null | string {
  const names = segmentsOf(hostPath);
  if (separatorOf(hostPath) === "\\") {
    const above = names.slice(0, -1);
    if (hostPath.startsWith("\\\\")) {
      return above.length < 2 ? null : `\\\\${above.join("\\")}`;
    }
    if (above.length === 0) {
      return null;
    }
    return above.length === 1 ? `${above.join("")}\\` : above.join("\\");
  }
  return names.length === 0 ? null : `/${names.slice(0, -1).join("/")}`;
}

/**
 * A folder on the computer the way a person writes it, the home folder as `~`.
 *
 * Only where a person would: `~` is how a Mac and a Linux desktop spell it, and
 * on Windows it is a character nobody there has ever seen a folder called, so a
 * path is written out in full.
 */
export function homeRelative(hostPath: string, home: string | undefined) {
  if (home === undefined || separatorOf(home) === "\\") {
    return hostPath;
  }
  if (hostPath === home) {
    return "~";
  }
  return hostPath.startsWith(`${home}/`)
    ? `~${hostPath.slice(home.length)}`
    : hostPath;
}

/** Whether a path is that folder or something inside it. */
export function isInside(hostPath: string, folder: string) {
  const base = folder.replace(/[/\\]$/, "");
  return hostPath === base || hostPath.startsWith(base + separatorOf(hostPath));
}

/** Where a path is once the app renamed or moved `from` to `to`: at the same place in it. */
export function pathAfterMove(
  hostPath: string,
  { from, to }: { from: string; to: string },
) {
  return isInside(hostPath, from)
    ? `${to}${hostPath.slice(from.length)}`
    : hostPath;
}

/**
 * Where paths are after one action moved many things: each by the deepest of
 * `moves` that holds it, found by the folders above the path, so asking costs
 * the same however many moved.
 */
export function pathAfterMoves(
  moves: readonly { from: string; to: string }[],
): (hostPath: string) => string {
  const byFrom = new Map(
    moves.map((move) => [move.from.replace(/[/\\]$/, ""), move]),
  );
  return (hostPath) => {
    const separator = separatorOf(hostPath);
    let folder = hostPath;
    while (folder !== "") {
      const move = byFrom.get(folder);
      if (move) {
        return pathAfterMove(hostPath, move);
      }
      folder = folder.slice(0, Math.max(folder.lastIndexOf(separator), 0));
    }
    return hostPath;
  };
}

/**
 * A path on the computer, extended by names below it.
 *
 * The names are spelled the way the path is: a shell path is always written
 * with slashes, and joining one onto a Windows folder with the slashes left in
 * gives `C:\Users\sam\Documents/report.pdf`, which every Windows API accepts
 * and no person there has ever written.
 */
export function joinHostPath(base: string, ...below: string[]) {
  const names = below.flatMap((part) => segmentsOf(part));
  if (names.length === 0) {
    return base;
  }
  return [base.replace(/[/\\]+$/, ""), ...names].join(separatorOf(base));
}

/**
 * Where a path on this computer sits under a root, as the browser spells a
 * prefix (with slashes, whatever the computer); null when it is not under it.
 */
export function relativeHostPath(root: string, hostPath: string) {
  const separator = root.includes("\\") ? "\\" : "/";
  const base = root.endsWith(separator) ? root : `${root}${separator}`;
  return hostPath.startsWith(base)
    ? hostPath.slice(base.length).split(separator).join("/")
    : null;
}

/** Every name along a path, in order, whichever way the path is spelled. */
export function segmentsOf(hostPath: string) {
  return hostPath
    .split(isWindowsPath(hostPath) ? /[/\\]/ : "/")
    .filter(Boolean);
}

/**
 * The separator the computer this path came from writes.
 *
 * Read off the path rather than off the platform, since these are pure and the
 * paths reach the window from the workspace already spelled its way.
 */
export function separatorOf(hostPath: string) {
  return isWindowsPath(hostPath) && hostPath.includes("\\") ? "\\" : "/";
}
