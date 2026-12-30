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

type PathOfFileId = NonNullable<HostFiles["pathOfFileId"]>;

let finder: { pathOf: PathOfFileId; staysAwayMs: number } | undefined;

/**
 * Sets how a folder is found by its id. Until then, and where the system has
 * no way to ask (Linux), no folder's id is kept and none is found.
 */
export function findProjectFoldersWith(
  pathOf: PathOfFileId | undefined,
  { staysAwayMs = STAYS_AWAY_MS }: { staysAwayMs?: number } = {},
): void {
  finder = pathOf && { pathOf, staysAwayMs };
}

/**
 * Where each project's folder that is gone from its path is now, by its old
 * path: the same folder by the id its disk gave it, asked of the disk and
 * never searched for. A folder at its path has its id kept for later.
 *
 * Being a project's opens a folder to that project's chats, and a rule holds
 * only at the path it names. So a folder is left as not found, with Locate…,
 * where following it would open what the person closed (`opensClosed`).
 */
export async function movedProjectFolders(): Promise<Map<string, string>> {
  const moved = new Map<string, string>();
  if (finder === undefined) {
    return moved;
  }
  const { pathOf, staysAwayMs } = finder;
  const seen = new Map<string, FolderId>();
  const found = new Map<string, string>();
  await Promise.all(
    [...(await readProjectFolderIds())].map(async ([folder, id]) => {
      const there = await folderAt(folder);
      if (there === "gone") {
        const now = id && (await whereIs(folder, id, pathOf));
        if (now !== undefined) {
          found.set(folder, now);
        }
      } else if (there && !isSameFolder(there, id)) {
        seen.set(folder, there);
      }
    }),
  );
  if (seen.size > 0) {
    await noteProjectFolderIds(seen);
  }
  if (found.size === 0) {
    return moved;
  }
  await sleep(staysAwayMs);
  const settings = await readablePermissionSettings();
  for (const [folder, now] of found) {
    if (
      (await folderAt(folder)) === "gone" &&
      settings !== undefined &&
      !opensClosed(settings, { from: folder, to: now })
    ) {
      moved.set(folder, now);
    }
  }
  return moved;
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
