import { PRIVATE_FOLDER_NAME } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";

import { CHAT_FOLDER_NAMES } from "../constants";
import {
  canonicalizeThroughMissing,
  composedPath,
  withoutDataVolume,
  withoutTrailingDots,
} from "./host-path";
import { PERSON_FOLDERS_IN_DATA_DIR } from "./workspace-layout";

/**
 * The files the app's own ways of showing one refuse, whoever asks: the file
 * channel the person's viewers read through, what a local page in the in-app
 * browser may load, and what the workspace lists and reads for Files.
 *
 * Two kinds are refused. A workspace's records, under a `.instrument` segment
 * anywhere but in the folders there that hold the person's own files
 * ({@link isRecordPath}). And the folders a {@link ViewRule} refuses, the
 * app's own data on this computer, but the folders in them it shows again.
 */

/**
 * Folders a file is refused under, and folders inside them where files are
 * shown again. The deepest folder holding a file decides, and a tie refuses.
 */
export interface ViewRule {
  /**
   * Local copies of a workspace's chats (`records/chats/` in its machine
   * folder), where each chat's `attachments/`, what was sent to it, is
   * viewable as it is in the workspace's `.instrument/chats/`.
   */
  chatCopies: readonly string[];
  refused: readonly string[];
  viewable: readonly string[];
  /**
   * Viewable folders inside the home data folder, every workspace's work
   * folders: a file in one is a record only by a `.instrument` below it.
   */
  work: readonly string[];
}

/**
 * Whether names differing only in case are one file, as they are on the
 * volumes macOS and Windows make by default. Folding there keeps a path
 * spelled in another case from slipping past a refused folder.
 */
const FOLD_CASE = process.platform === "darwin" || process.platform === "win32";

/**
 * Whether a path is one of the app's records by its names: under a
 * `.instrument` folder, matched in any case, and not in one of the folders
 * there that hold the person's own files (`PERSON_FOLDERS_IN_DATA_DIR`:
 * what they attached to a chat, and their drafts), each named in the app's own
 * spelling. A second `.instrument` below the first is a record
 * again, and so is a path with a step up or a step in place below it, which
 * could name a record from inside one of those folders. Separated by either
 * slash, for a path from a URL as for one on Windows, where a name ending in
 * dots or spaces (`.instrument.`) is the name without them.
 */
export function isRecordPath(
  hostPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const names = hostPath.split(/[/\\]+/);
  const isPrivate = (name: string) =>
    withoutTrailingDots(name, platform).toLowerCase() === PRIVATE_FOLDER_NAME;
  const at = names.findIndex(isPrivate);
  if (at === -1) {
    return false;
  }
  const below = names.slice(at + 1).filter((name) => name !== "");
  return (
    below.some((name) => isPrivate(name) || name === "." || name === "..") ||
    !PERSON_FOLDERS_IN_DATA_DIR.some((folder) =>
      folder.every((name, index) => {
        const actual = below[index];
        return actual !== undefined && (name === "*" || name === actual);
      }),
    )
  );
}

/**
 * Whether an absolute path names one of the app's records ({@link isRecordPath}),
 * read below a work folder from that folder down, since the folder itself is
 * under `~/.instrument` in the installed app.
 */
export function isRecordByName(asked: string, rule: ViewRule): boolean {
  const hostPath = opened(path.resolve(asked));
  const work = rule.work.find((root) => isAtOrUnder(hostPath, root));
  return isRecordPath(
    work === undefined ? hostPath : hostPath.slice(opened(work).length),
  );
}

/**
 * Whether the file an absolute path names is refused by its name alone,
 * with its steps up and in place taken first, so a viewable folder spelled
 * on the way to a refused one does not stand for it, and spelled as the
 * system opens it ({@link opened}). Where the name really leads is
 * {@link isRefusedFile}.
 */
export function isRefusedByName(asked: string, rule: ViewRule): boolean {
  const hostPath = opened(path.resolve(asked));
  if (isRecordByName(hostPath, rule)) {
    return true;
  }
  let deepest: undefined | { length: number; refused: boolean };
  for (const [roots, refused] of [
    [rule.refused, true],
    [[...rule.viewable, ...attachmentsFolders(hostPath, rule)], false],
  ] as const) {
    for (const root of roots) {
      const { length } = opened(root);
      if (
        isAtOrUnder(hostPath, root) &&
        (deepest === undefined ||
          length > deepest.length ||
          (length === deepest.length && refused))
      ) {
        deepest = { length, refused };
      }
    }
  }
  return deepest?.refused ?? false;
}

/**
 * Whether the file a resolved, absolute path names is refused, by its name or
 * by where the name really leads: a symlink elsewhere could otherwise point
 * into a refused folder. A file that does not exist yet is judged where it
 * would be made, through the folders above it that do, since a write makes
 * it there; a path that cannot be followed at all is refused.
 */
export async function isRefusedFile(
  hostPath: string,
  rule: ViewRule,
): Promise<boolean> {
  if (isRefusedByName(hostPath, rule)) {
    return true;
  }
  let real: null | string;
  try {
    real = await fs.promises.realpath(hostPath);
  } catch {
    real = canonicalizeThroughMissing(hostPath);
  }
  return real === null || isRefusedByName(real, rule);
}

/**
 * The `attachments/` folder of a chat in a local copy of chats that a path
 * is at or under: one name below the copy, then `attachments`.
 */
function attachmentsFolders(hostPath: string, rule: ViewRule): string[] {
  return rule.chatCopies.flatMap((copy) => {
    const root = opened(copy);
    if (!isAtOrUnder(hostPath, root)) {
      return [];
    }
    const [chat, folder] = hostPath.slice(root.length + 1).split(path.sep);
    return chat &&
      folder !== undefined &&
      foldCase(folder) === foldCase(CHAT_FOLDER_NAMES.attachments)
      ? [path.join(root, chat, folder)]
      : [];
  });
}

function foldCase(hostPath: string) {
  return FOLD_CASE ? hostPath.toLowerCase() : hostPath;
}

/**
 * A path as the system opens it: on macOS off the Data volume, which
 * firmlinks join to `/` and `realpath` leaves alone, and with its accents
 * composed, and on Windows without the dots and spaces that end a name.
 */
function opened(hostPath: string) {
  return withoutTrailingDots(withoutDataVolume(composedPath(hostPath)));
}

function isAtOrUnder(hostPath: string, root: string) {
  const folded = foldCase(hostPath);
  const foldedRoot = foldCase(opened(root));
  return folded === foldedRoot || folded.startsWith(`${foldedRoot}${path.sep}`);
}
