import fs from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { type DiskSpace } from "../schemas/disk-space";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { filesFolderPath } from "./chat/output-folder";
import { getCurrentDate } from "./get-current-date";
import { partsAfter, rolledOverAfter } from "./last-told";
import { workDir } from "./work-dir";
import { shellPath } from "./workspace-fs-layout";

const GB = 1024 ** 3;

/**
 * Under this much free, a disk is low: 5 GB, or 5% of a disk smaller than
 * 100 GB. A disk told low is told it has room again only at twice this, so
 * one hovering at the line is not told each way in turn.
 */
function lowDiskBelow(total: number): number {
  return Math.min(5 * GB, total * 0.05);
}

/** Under this much free, a disk is named beside a command that failed. */
const NEARLY_FULL_BELOW = GB;

/** What a command prints when a write found the disk full, on any platform. */
const NO_SPACE_OUTPUT =
  /no space left on device|ENOSPC|disk quota exceeded|EDQUOT|not enough space on the disk/i;

/**
 * The folders whose disks a chat writes to: its work folder, where its shell
 * runs, and the Files folder its finished work goes to. Usually one disk.
 */
function chatFolders(chatId: ChatId): string[] {
  return [workDir(chatId), filesFolderPath()];
}

/**
 * The space on the disk holding each folder, one entry per disk, named by
 * the first of the folders on it. A folder not made yet is measured at its
 * nearest parent that is there; one that cannot be measured is left out.
 */
export async function diskSpaceOf(
  folders: readonly string[],
): Promise<DiskSpace[]> {
  const seen = new Set<number>();
  const disks: DiskSpace[] = [];
  for (const folder of folders) {
    const measured = await measure(folder).catch(() => undefined);
    if (measured === undefined || seen.has(measured.device)) {
      continue;
    }
    seen.add(measured.device);
    disks.push({
      folder: shellPath(folder),
      free: measured.free,
      total: measured.total,
    });
  }
  return disks;
}

async function measure(
  folder: string,
): Promise<{ device: number; free: number; total: number } | undefined> {
  let at = folder;
  for (;;) {
    try {
      const [stats, space] = await Promise.all([fs.stat(at), fs.statfs(at)]);
      const total = space.blocks * space.bsize;
      // A file system that reports no size (some network and virtual ones)
      // has nothing to say.
      return total > 0
        ? { device: stats.dev, free: space.bavail * space.bsize, total }
        : undefined;
    } catch (error) {
      const parent = path.dirname(at);
      if (
        parent === at ||
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      ) {
        throw error;
      }
      at = parent;
    }
  }
}

/**
 * The disks to name beside a command that exited non-zero: each one nearly
 * full, or every one the chat writes to when the command said a disk was
 * full, since then how much is free is what the agent works from. Empty
 * when neither.
 */
export async function disksAfterFailure(
  chatId: ChatId,
  output: string,
): Promise<DiskSpace[]> {
  const said = NO_SPACE_OUTPUT.test(output);
  const disks = await diskSpaceOf(chatFolders(chatId)).catch(() => []);
  return said ? disks : disks.filter((disk) => disk.free < NEARLY_FULL_BELOW);
}

/**
 * Each measured disk whose side of the line differs from what the session
 * was last told, at its side now. A disk never told of counts as having
 * room, so a disk with room is never mentioned.
 */
export function diskSpaceChanges(
  history: SessionMessage.WithParts[],
  sessionId: StoreId.Session,
  measured: readonly DiskSpace[],
): SessionMessageDataPart.DiskSpaceDataPart["disks"] {
  const toldLow = new Map<string, boolean>();
  for (const part of partsAfter(
    history,
    ["data-diskSpace"],
    rolledOverAfter(history, sessionId),
  )) {
    for (const disk of part.data.disks) {
      toldLow.set(disk.folder, disk.low);
    }
  }
  return measured.flatMap((disk) => {
    const line = lowDiskBelow(disk.total);
    const wasLow = toldLow.get(disk.folder) === true;
    const low = disk.free < (wasLow ? 2 * line : line);
    return low === wasLow ? [] : [{ ...disk, low }];
  });
}

/**
 * The note for the message being sent when a disk the chat writes to ran
 * low, or has room again after the session was told it was low; undefined
 * otherwise. Measured once, at send time: nothing watches the disk between
 * messages, and a command that fails for want of space says so itself
 * (`disksAfterFailure`).
 */
export async function detectDiskSpaceChange({
  chatId,
  history,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  /** The session's messages the note is worked out from; see `newMessage`. */
  history: SessionMessage.WithParts[];
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  const measured = await diskSpaceOf(chatFolders(chatId)).catch(() => []);
  const disks = diskSpaceChanges(history, sessionId, measured);
  if (disks.length === 0) {
    return undefined;
  }
  return {
    data: { disks },
    metadata: {
      createdAt: getCurrentDate(),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    type: "data-diskSpace",
  };
}
