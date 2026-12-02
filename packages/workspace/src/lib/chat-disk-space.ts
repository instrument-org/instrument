import { type ChatId } from "../schemas/chat-id";
import { type DiskSpace } from "../schemas/disk-space";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { ChatReads } from "./chat-reads";
import { filesFolderPath } from "./chat/output-folder";
import { diskSpaceOf, isLowOnSpace } from "./disk-space";
import { getCurrentDate } from "./get-current-date";
import { partsAfter, rolledOverAfter } from "./last-told";
import { workDir } from "./work-dir";

/** Under this much free, a disk is named beside a command that failed. */
const NEARLY_FULL_BELOW = 1024 ** 3;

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
  /** The boundary stored on the session (`rolledOverAfter`). */
  boundary?: StoreId.Message,
): SessionMessageDataPart.DiskSpaceDataPart["disks"] {
  const toldLow = new Map<string, boolean>();
  for (const part of partsAfter(
    history,
    ["data-diskSpace"],
    rolledOverAfter(history, sessionId, boundary),
  )) {
    for (const disk of part.data.disks) {
      toldLow.set(disk.folder, disk.low);
    }
  }
  return measured.flatMap((disk) => {
    const wasLow = toldLow.get(disk.folder) === true;
    const low = isLowOnSpace(disk, wasLow);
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
  const session = await ChatReads.session({ chatId, sessionId });
  const disks = diskSpaceChanges(
    history,
    sessionId,
    measured,
    session.isOk() ? session.value.rolledOverAfterMessageId : undefined,
  );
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
