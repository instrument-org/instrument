import {
  computerFolderViewsAtom,
  computerViewAtom,
} from "@/client/atoms/window";
import { isMacOS } from "@/client/lib/utils";
import { COMPUTER_ROOT, RECENTS_ROOT } from "@/shared/computer-href";
import { expandHomePath } from "@instrument-org/shared";
import { getDefaultStore } from "jotai";

import { arrivalView } from "./files-step";
import {
  isInside,
  joinHostPath,
  nameOf,
  parentFolderOf,
  segmentsOf,
} from "./host-path";

/**
 * What a folder's layout and order are kept under: where it is on the
 * computer, a root under `~` spelled out below the home folder, or the
 * recents' own root for the recents.
 */
export function folderViewKey(
  root: string,
  prefix: string,
  home: string | undefined,
) {
  if (root === RECENTS_ROOT) {
    return RECENTS_ROOT;
  }
  const rootHostPath =
    root === "~" && home
      ? home
      : root.startsWith("~/") && home
        ? joinHostPath(home, root.slice(2))
        : root;
  return joinHostPath(rootHostPath, prefix);
}

/**
 * The layout a folder opens in when arrived at directly, read from what the
 * window keeps: the folder's own, or the last one chosen anywhere.
 */
export function arrivalViewOf(root: string, prefix: string) {
  const store = getDefaultStore();
  const key = folderViewKey(root, prefix, window.api.homeDir);
  return arrivalView(
    store.get(computerFolderViewsAtom)[key]?.view,
    store.get(computerViewAtom),
  );
}

/**
 * Where up from the top of a tab's tree goes: the folder the root sits in,
 * with the root selected in it. Nothing is above a disk.
 */
export function rootParentSearch(
  rootHostPath: string | undefined,
  /** Whether the root is the top of a disk, though a folder is above it: `/Volumes/Backup`. */
  { isDisk = false }: { isDisk?: boolean | undefined } = {},
) {
  if (!rootHostPath) {
    return undefined;
  }
  // Up from the top of a disk is the computer, every disk side by side.
  const above = parentFolderOf(rootHostPath);
  if (above === null || isDisk) {
    return { path: "", root: COMPUTER_ROOT };
  }
  return {
    path: "",
    root: above,
    select: `${segmentsOf(rootHostPath).at(-1) ?? ""}/`,
  };
}

/**
 * Whether macOS asks the person before the app reads a folder, the first
 * time it does: in Desktop, Documents, Downloads, iCloud Drive or a disk
 * (`macosGuardedRoot`, which main answers by). A pointer passing over one is
 * no reason to raise that question, so these are read when opened.
 */
export function macosAsksFirst(hostPath: string) {
  if (!isMacOS()) {
    return false;
  }
  const home = window.api.homeDir;
  const at = expandHomePath(hostPath, home);
  return (
    // oxlint-disable-next-line studio/no-os-words -- a folder name, never shown
    ["Desktop", "Documents", "Downloads", "Library/Mobile Documents"].some(
      (name) => {
        const root = `${home}/${name}`;
        return at === root || at.startsWith(`${root}/`);
      },
    ) || /^\/Volumes\/[^/]+/.test(at)
  );
}

/** What can move into `folder`: nothing already there, and no folder into itself. */
export function movableInto<T extends { hostPath: string }>(
  sources: readonly T[],
  folder: string,
) {
  return sources.filter(
    (source) =>
      joinHostPath(folder, nameOf(source.hostPath)) !== source.hostPath &&
      !isInside(folder, source.hostPath),
  );
}

/** The folder above a prefix like `docs/notes/`, as a prefix. */
export function parentPrefixOf(prefix: string) {
  const at = prefix.replace(/\/$/u, "").lastIndexOf("/");
  return at === -1 ? "" : prefix.slice(0, at + 1);
}

export function isSamePathSet(
  left: readonly string[],
  right: readonly string[],
) {
  const those = new Set(right);
  return (
    left.length > 0 &&
    left.length === those.size &&
    left.every((path) => those.has(path))
  );
}

/** A folder prefix and every folder above it, root first: `a/b/` is `""`, `a/`, `a/b/`. */
export function prefixesOf(folder: string): string[] {
  const prefixes = [""];
  let at = "";
  for (const part of folder.split("/").filter(Boolean)) {
    at = `${at}${part}/`;
    prefixes.push(at);
  }
  return prefixes;
}

/**
 * The path a thing beside this one would have: the same folder, a name of its
 * own, and a folder stays a folder. What a rename or a duplicate leaves the
 * selection on, said in the paths the browser knows things by.
 */
export function siblingPath(path: string, name: string) {
  const isFolder = path.endsWith("/");
  const trimmed = isFolder ? path.slice(0, -1) : path;
  const at = trimmed.lastIndexOf("/");
  return `${at === -1 ? "" : trimmed.slice(0, at + 1)}${name}${isFolder ? "/" : ""}`;
}
