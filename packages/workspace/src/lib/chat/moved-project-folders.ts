import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { hostPathWithin } from "../host-path";
import { type HostFiles } from "../host-files";
import {
  type PermissionSettings,
  reachOf,
  readablePermissionSettings,
  rulesFor,
} from "../permissions/rules";
import { report } from "../reporter";
import {
  type FolderId,
  noteProjectFolderIds,
  readProjectFolderIds,
} from "./project-folders-file";

/**
 * How long a folder has to stay away from its path before it counts as
 * moved: some tools rename a folder aside and put a new one in its place.
 */
const STAYS_AWAY_MS = 300;

/**
 * How long a list of the projects waits for a folder to be looked at. A disk
 * that has stopped answering, a network drive whose server is gone, can hold
 * a look for good, and nothing cancels one.
 */
const FOLDER_ANSWER_MS = 500;

type PathOfFileId = NonNullable<HostFiles["pathOfFileId"]>;

type Finder = { answerMs: number; pathOf: PathOfFileId; staysAwayMs: number };

let finder: Finder | undefined;

/**
 * Sets how a folder is found by its id. Until then, and where the system has
 * no way to ask (Linux), no folder's id is kept and none is found.
 */
export function findProjectFoldersWith(
  pathOf: PathOfFileId | undefined,
  {
    answerMs = FOLDER_ANSWER_MS,
    staysAwayMs = STAYS_AWAY_MS,
  }: { answerMs?: number; staysAwayMs?: number } = {},
): void {
  finder = pathOf && { answerMs, pathOf, staysAwayMs };
}

/** Whether this computer can find a moved folder by its id ({@link findProjectFoldersWith}). */
export function findsMovedFolders(): boolean {
  return finder !== undefined;
}

/** What a look at one folder found: its id to keep, or where it is now, and nothing where neither can be told. */
type Found = { id: FolderId } | { now: string } | undefined;

/**
 * The folders whose look has outlasted `answerMs` and is still going. None is
 * looked at again meanwhile, so a disk that never answers holds one of the
 * file system's threads for each folder however often projects are listed.
 */
const unanswered = new Set<string>();

/**
 * Whether a project's folder is on a disk that is not answering, as of the
 * last {@link movedProjectFolders}: a read of anything in it would wait too.
 */
export function isFolderUnanswered(folder: string): boolean {
  return unanswered.has(folder);
}

/**
 * Where each project's folder that is gone from its path is now, by its old
 * path: the same folder by the id its disk gave it, asked of the disk and
 * never searched for. A folder at its path has its id kept for later.
 *
 * A folder whose look takes longer than `answerMs` is left out, as neither
 * gone nor there. Its look goes on, and `movedLate` is called with the move
 * if it finds one.
 *
 * For one caller at a time, as `followMovedFolders` calls it: two at once
 * would each look at every folder.
 *
 * Being a project's opens a folder to that project's chats, and a rule holds
 * only at the path it names. So a folder is left as not found, with Locate…,
 * where following it would open what the person closed (`opensClosed`).
 */
export async function movedProjectFolders(
  movedLate: (moved: Map<string, string>) => Promise<void>,
): Promise<Map<string, string>> {
  if (finder === undefined) {
    return new Map();
  }
  const how = finder;
  const found = new Map<string, Found>();
  const folders = [...(await readProjectFolderIds())];
  const tooLate = sleep(how.answerMs, undefined, { ref: false });
  await Promise.all(
    folders.map(async ([folder, id]) => {
      if (unanswered.has(folder)) {
        return;
      }
      const look = lookAt(folder, id, how);
      const inTime = await Promise.race([
        look.then((what) => ({ what })),
        tooLate,
      ]);
      if (inTime) {
        found.set(folder, inTime.what);
        return;
      }
      unanswered.add(folder);
      void look
        .finally(() => unanswered.delete(folder))
        .then(async (what) => {
          const moved = await movesToFollow(new Map([[folder, what]]));
          if (moved.size > 0) {
            await movedLate(moved);
          }
        })
        .catch(report);
    }),
  );
  return movesToFollow(found);
}

/** Looks at one folder: at its path, and by its id where it is gone from there and stays away. */
async function lookAt(
  folder: string,
  id: FolderId | undefined,
  { pathOf, staysAwayMs }: Finder,
): Promise<Found> {
  const there = await folderAt(folder);
  if (there !== "gone") {
    return there && !isSameFolder(there, id) ? { id: there } : undefined;
  }
  const now = id && (await whereIs(folder, id, pathOf));
  if (now === undefined) {
    return undefined;
  }
  await sleep(staysAwayMs);
  return (await folderAt(folder)) === "gone" ? { now } : undefined;
}

/** Keeps the ids found, and answers the moves that open nothing the person closed. */
async function movesToFollow(
  found: ReadonlyMap<string, Found>,
): Promise<Map<string, string>> {
  const ids = new Map<string, FolderId>();
  const moved = new Map<string, string>();
  for (const [folder, what] of found) {
    if (what && "id" in what) {
      ids.set(folder, what.id);
    } else if (what) {
      moved.set(folder, what.now);
    }
  }
  if (ids.size > 0) {
    await noteProjectFolderIds(ids);
  }
  if (moved.size === 0) {
    return moved;
  }
  const settings = await readablePermissionSettings();
  return new Map(
    [...moved].filter(
      ([from, to]) =>
        settings !== undefined && !opensClosed(settings, { from, to }),
    ),
  );
}

/** The id of the folder at a path, `gone` where nothing is there, and nothing where that can't be told or it is a file. */
async function folderAt(
  folder: string,
): Promise<"gone" | FolderId | undefined> {
  try {
    const stats = await fs.promises.stat(folder, { bigint: true });
    return stats.isDirectory()
      ? { created: String(stats.birthtimeNs), fileId: String(stats.ino) }
      : undefined;
  } catch (error) {
    return error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
      ? "gone"
      : undefined;
  }
}

/**
 * How far apart the times two looks at one folder say it was made can be, in
 * nanoseconds: iCloud writes a folder's back a few nanoseconds off.
 */
const SAME_TIME_NS = 1_000_000n;

/**
 * Whether two ids are one folder's. A disk can give a deleted folder's number
 * to a new one, and two disks can have the same number, so when it was made
 * has to match too.
 */
function isSameFolder(one: FolderId, other: FolderId | undefined): boolean {
  if (one.fileId !== other?.fileId) {
    return false;
  }
  const apart = BigInt(one.created) - BigInt(other.created);
  return apart < SAME_TIME_NS && apart > -SAME_TIME_NS;
}

/** Where the folder with an id is, asked of the disk that the nearest folder still there above its old path is on. */
async function whereIs(
  folder: string,
  id: FolderId,
  pathOf: PathOfFileId,
): Promise<string | undefined> {
  let above = path.dirname(folder);
  while ((await folderAt(above)) === "gone" && path.dirname(above) !== above) {
    above = path.dirname(above);
  }
  const now = await pathOf(above, id.fileId);
  const there = now === undefined ? undefined : await folderAt(now);
  return there && there !== "gone" && isSameFolder(there, id) ? now : undefined;
}

/**
 * Whether following a project's folder would open what the person closed:
 * its new place is Not allowed, or a rule that asks first or allows nothing,
 * in Settings › Permissions or from a Not now in a chat, is on the folder or
 * on something in it at the old path.
 */
function opensClosed(
  settings: PermissionSettings,
  { from, to }: { from: string; to: string },
): boolean {
  const closed = [
    ...settings.folders.flatMap((rule) =>
      rule.level === "allow" ? [] : [rule.path],
    ),
    ...Object.values(settings.chats).flatMap((chat) =>
      chat.denials.flatMap((denial) =>
        denial.kind === "folder" ? [denial.target] : [],
      ),
    ),
  ];
  return (
    reachOf(rulesFor({ settings }), to, "read").level === "never" ||
    closed.some((each) => hostPathWithin(from, each) !== null)
  );
}
