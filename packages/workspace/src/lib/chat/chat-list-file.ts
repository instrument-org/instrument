import path from "node:path";
import { isEqual, pick } from "radashi";

import { publisher } from "../../rpc/publisher";
import { updateJsonRecord } from "../json-record-file";
import { CHAT_LIST_FILE_NAME } from "../local-records/device-files";
import { runningDevicesFolder } from "../local-records/held-copies";
import { whenWorkspaceHasPhone } from "../records/device-file";
import { type DeviceId } from "../records/device-id";
import { getWorkspaceConfig } from "../workspace-config";
import { type Chat } from "./chats";
import { liveChatList } from "./live-chat-list";
import { report } from "../reporter";
import { type NextMessages, nextMessagesOfRow } from "./next-message";

/**
 * Every chat's row as this device lists it, written whole into this device's
 * own `.instrument/devices/<device>/chat-list.json` (in the local copy, which
 * the copier sends), for a device that reads
 * the workspace through a sync engine and cannot afford to read every chat's
 * records before it shows a list. A phone opening an iCloud Drive workspace
 * lists each chat by listing its folder, which waits on the sync engine
 * folder by folder: minutes for a thousand chats, where this one file takes
 * seconds.
 *
 * Written only once a phone has used the workspace (`whenWorkspaceHasPhone`),
 * and at once when one first does, so its first list comes from the file.
 *
 * Derived, like `workspace.db`, and never the truth: a reader takes the
 * newest of the devices' files by `writtenAt` to show a list at once, and
 * reads the chats' records behind it as they arrive. One writer per file,
 * as everything in the folder has, so a sync engine never has two versions
 * of it to choose between.
 */

/** The file's shape, which a reader checks before it reads the rows. */
const CHAT_LIST_FORMAT = 1;

/**
 * How long after the list moves the file is written: at most once in this
 * long while a chat is busy, since each write sends the whole file to the
 * sync engine again. A reader keeps up with a chat it has open from that
 * chat's records, so the file only has to be close.
 */
const WRITE_AFTER_MS = 10_000;

/**
 * How long after a turn ends, or a chat's suggested next messages come or go,
 * the file is written, whatever the wait above says: a finished reply is the
 * change a person looks at their phone for, and the moment gives the list
 * time to take in the turn's last records. Suggestions are made at most once
 * each time a chat settles, seconds after the turn, so they cost one more
 * write.
 */
const TURN_END_WRITE_MS = 1000;

/**
 * What a row in the file carries of the chat's own row: what a list shows of
 * a chat at rest. What only this process knows while it runs (a turn under
 * way, the tasks at work, the step a turn is on) stays out, and so does the
 * opening message, which can carry whole attachments.
 */
const ROW_FIELDS = [
  "archived",
  "createdAt",
  "holds",
  "id",
  "lastAsk",
  "lastReplyAt",
  "lastUserMessageAt",
  "latest",
  "sessionId",
  "starred",
  "status",
  "title",
  "titled",
  "project",
  "schedule",
  "unread",
  "unreadByUser",
  "updatedAt",
] as const satisfies (keyof Chat)[];

type ChatListRow = Pick<Chat, (typeof ROW_FIELDS)[number]> & {
  /**
   * What this computer suggests the person send next, while it does. It
   * names the reply it follows because this file and the chat's records reach
   * a reader apart: one whose newest reply is another shows none.
   */
  nextMessages?: NextMessages;
};

/** The file's contents for a list of chats. */
function chatListFile(
  chats: readonly Chat[],
  { device, writtenAt }: { device: DeviceId; writtenAt: Date },
): {
  chats: ChatListRow[];
  device: DeviceId;
  format: number;
  writtenAt: string;
} {
  return {
    chats: chats.map((chat) => {
      const nextMessages = nextMessagesOfRow(chat);
      return {
        ...pick(chat, [...ROW_FIELDS]),
        ...(nextMessages && { nextMessages }),
      };
    }),
    device,
    format: CHAT_LIST_FORMAT,
    writtenAt: writtenAt.toISOString(),
  };
}

/**
 * Writes the file from the live chat list for as long as the process runs,
 * once a phone has used the workspace: once the list is first read after the
 * phone is first seen, then at most every `WRITE_AFTER_MS` while it moves and
 * a moment after any turn ends or suggestions come or go, and not at all for
 * a move that leaves every row the file carries as it was (a step a running
 * turn is on, say). The list is followed only from then: on a workspace no
 * phone has used, reading every chat's records at launch would compete with
 * the window's own first reads for a file that is never written. Stops with `signal`.
 */
export function startChatListFile({
  onWrite,
  signal,
  turnEndWriteMs = TURN_END_WRITE_MS,
  whenPhone = whenWorkspaceHasPhone,
  writeAfterMs = WRITE_AFTER_MS,
}: {
  /** Passed by a test, so it can wait for a write rather than a clock. */
  onWrite?: () => void;
  signal?: AbortSignal;
  turnEndWriteMs?: number;
  /** Passed by a test, so it can say a phone arrived without a folder watch. */
  whenPhone?: typeof whenWorkspaceHasPhone;
  writeAfterMs?: number;
} = {}): void {
  const config = getWorkspaceConfig();
  const { devicesDir } = runningDevicesFolder();
  const ownFile = path.posix.join(config.deviceId, CHAT_LIST_FILE_NAME);
  const file = path.join(devicesDir, ownFile);
  // Unread until the live list first answers, which it is followed for only
  // once a phone has used the workspace; until then a turn's end has nothing
  // to write: an empty list would show a phone no chats.
  let latest: readonly Chat[] | undefined;
  let written: ChatListRow[] | undefined;
  let timer: NodeJS.Timeout | undefined;

  const writeSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void write(), turnEndWriteMs);
  };
  const stopHearingTurns = publisher.subscribe("session.done", writeSoon);
  const stopHearingSuggestions = publisher.subscribe(
    "chat.nextMessage",
    writeSoon,
  );
  signal?.addEventListener("abort", () => {
    stopHearingTurns();
    stopHearingSuggestions();
    clearTimeout(timer);
  });

  const write = async () => {
    timer = undefined;
    if (latest === undefined) {
      return;
    }
    const contents = chatListFile(latest, {
      device: config.deviceId,
      writtenAt: new Date(),
    });
    if (written !== undefined && isEqual(contents.chats, written)) {
      return;
    }
    try {
      await updateJsonRecord(file, () => contents);
      written = contents.chats;
      onWrite?.();
    } catch (error) {
      report(error);
    }
  };

  const follow = async () => {
    try {
      let first = true;
      for await (const chats of liveChatList(signal)) {
        latest = chats;
        if (first) {
          first = false;
          void write();
        } else {
          timer ??= setTimeout(() => void write(), writeAfterMs);
        }
      }
    } catch (error) {
      if (!signal?.aborted) {
        report(error);
      }
    }
  };

  void whenPhone({ devicesDir, signal }).then((found) => {
    if (found) {
      void follow();
    }
  });
}
