import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TASKS_DIR_NAME } from "../constants";
import { diskSpaceModelNote } from "../model-text/notes/disk-space-model-text";
import { type ChatId } from "../schemas/chat-id";
import { type DiskSpace } from "../schemas/disk-space";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { writeMessage } from "../test/helpers/told-history";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { diskSpaceChanges, disksAfterFailure } from "./chat-disk-space";
import { diskSpaceOf } from "./disk-space";
import { readModelWindow } from "./model-window";
import { shellPath } from "./shell-path";

const GB = 1024 ** 3;
const sessionId = StoreId.newSessionId();

let chats = 0;
let chatId: ChatId;
let root: string;

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "disk-space-test-")),
  );
  const dir = path.join(root, TASKS_DIR_NAME, `disk-space-${++chats}`);
  await fs.mkdir(dir, { recursive: true });
  chatId = createMockChatConfigForDir(dir).chatId;
  await chatFor(sessionId, chatId);
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

/** A 500 GB disk with `free` gigabytes free; its line is 5 GB. */
function disk(free: number): DiskSpace {
  return { folder: "/work", free: free * GB, total: 500 * GB };
}

/**
 * What the next message would be told with the disk at `free` gigabytes,
 * written with it as a turn does, as `low` or `room` per disk, or undefined.
 */
async function send(free: number) {
  const history = (
    await ChatReads.history({ chatId, sessionId })
  )._unsafeUnwrap();
  const disks = diskSpaceChanges(history, [disk(free)]);
  if (disks.length === 0) {
    await writeMessage(chatId, sessionId, "user", []);
    return undefined;
  }
  await writeMessage(chatId, sessionId, "user", [
    { data: { disks }, type: "data-diskSpace" },
  ]);
  return disks.map((one) => (one.low ? "low" : "room")).join(" ");
}

describe("diskSpaceChanges", () => {
  it("says nothing of a disk with room", async () => {
    expect(await send(80)).toBeUndefined();
  });

  it("tells a disk low once, and that it has room only at twice the line", async () => {
    expect(await send(80)).toBeUndefined();
    expect(await send(4)).toBe("low");
    expect(await send(3)).toBeUndefined();
    // Over the line but under twice it: still low as far as it was told.
    expect(await send(7)).toBeUndefined();
    expect(await send(12)).toBe("room");
    expect(await send(7)).toBeUndefined();
    expect(await send(2)).toBe("low");
  });

  it("puts the line at 5% on a small disk", async () => {
    const history = (
      await ChatReads.history({ chatId, sessionId })
    )._unsafeUnwrap();
    const small = { folder: "/work", total: 64 * GB };
    expect(diskSpaceChanges(history, [{ ...small, free: 3.3 * GB }])).toEqual(
      [],
    );
    expect(
      diskSpaceChanges(history, [{ ...small, free: 3.1 * GB }]),
    ).toMatchObject([{ low: true }]);
  });

  it("tells a low disk again once a rollover cut the note that told it", async () => {
    expect(await send(4)).toBe("low");
    // The newest message keeps its notes, so the one before it loses its own.
    expect(await send(4)).toBeUndefined();
    const boundary = await writeMessage(chatId, sessionId, "assistant", [
      {
        data: { droppedMessages: 0, retainedUserMessages: 2 },
        type: "data-contextRollover",
      },
    ]);
    (
      await ChatWrites.rollover({
        after: boundary,
        chatId,
        sessionId,
        usableTokens: undefined,
        windows: undefined,
      })
    )._unsafeUnwrap();
    expect(await send(4)).toBe("low");
  });

  it("stays quiet about a low disk a rollover carried the note of", async () => {
    expect(await send(4)).toBe("low");
    const after = await writeMessage(chatId, sessionId, "assistant", []);
    (
      await ChatWrites.rollover({
        after,
        chatId,
        sessionId,
        usableTokens: undefined,
        windows: undefined,
      })
    )._unsafeUnwrap();

    const window = await readModelWindow({
      chatId,
      model: undefined,
      sessionId,
    });
    expect(
      window
        ?.flatMap((message) => message.parts)
        .filter((part) => part.type === "data-diskSpace"),
    ).toHaveLength(1);
    expect(await send(4)).toBeUndefined();
  });

  // A task inherits its chat's boundary, whose mark is the chat's, so the
  // chat's note from before it is not in what the task is sent: the
  // boundary stored on the task is where what it was told starts.
  it("tells a task forked past its chat's rollover that a disk is low", async () => {
    expect(await send(4)).toBe("low");
    await writeMessage(chatId, sessionId, "assistant", []);
    await send(4);
    const boundary = await writeMessage(chatId, sessionId, "assistant", [
      {
        data: { droppedMessages: 2, retainedUserMessages: 2 },
        type: "data-contextRollover",
      },
    ]);
    const rollover = {
      after: boundary,
      chatId,
      usableTokens: undefined,
      windows: undefined,
    };
    (await ChatWrites.rollover({ ...rollover, sessionId }))._unsafeUnwrap();
    // A task forked there, inheriting the boundary as `task new` does.
    const taskSessionId = StoreId.newSessionId();
    (
      await ChatWrites.startSession(chatId, {
        createdAt: new Date(),
        forkedAt: boundary,
        id: taskSessionId,
        parent: sessionId,
        startedAs: "Task",
      })
    )._unsafeUnwrap();
    (
      await ChatWrites.rollover({ ...rollover, sessionId: taskSessionId })
    )._unsafeUnwrap();
    const history = (
      await ChatReads.history({ chatId, sessionId: taskSessionId })
    )._unsafeUnwrap();

    expect(diskSpaceChanges(history, [disk(4)])).toMatchObject([{ low: true }]);
  });

  // What the task is sent holds no note of it, which is why it is news.
  it("sends a task forked past its chat's rollover none of the chat's disk notes", async () => {
    expect(await send(4)).toBe("low");
    await writeMessage(chatId, sessionId, "assistant", []);
    await send(4);
    const boundary = await writeMessage(chatId, sessionId, "assistant", []);
    const taskSessionId = StoreId.newSessionId();
    (
      await ChatWrites.startSession(chatId, {
        createdAt: new Date(),
        forkedAt: boundary,
        id: taskSessionId,
        parent: sessionId,
        startedAs: "Task",
      })
    )._unsafeUnwrap();
    (
      await ChatWrites.rollover({
        after: boundary,
        chatId,
        sessionId: taskSessionId,
        usableTokens: undefined,
        windows: undefined,
      })
    )._unsafeUnwrap();

    const window = await readModelWindow({
      chatId,
      model: undefined,
      sessionId: taskSessionId,
    });

    expect(window).toBeDefined();
    expect(
      window
        ?.flatMap((message) => message.parts)
        .filter((part) => part.type === "data-diskSpace"),
    ).toEqual([]);
  });
});

describe("diskSpaceOf", () => {
  it("measures a disk once however many of its folders are named", async () => {
    const disks = await diskSpaceOf([root, path.join(root, TASKS_DIR_NAME)]);
    expect(disks).toHaveLength(1);
    expect(disks[0]?.folder).toBe(shellPath(root));
    expect(disks[0]?.free).toBeGreaterThan(0);
    expect(disks[0]?.total).toBeGreaterThanOrEqual(disks[0]?.free ?? 0);
  });

  it("measures a folder not made yet at its nearest parent", async () => {
    const disks = await diskSpaceOf([path.join(root, "not", "made", "yet")]);
    expect(disks).toMatchObject([
      { folder: shellPath(path.join(root, "not", "made", "yet")) },
    ]);
  });
});

describe("disksAfterFailure", () => {
  it("names the chat's disks when the command said a disk was full", async () => {
    expect(
      await disksAfterFailure(chatId, "write: No space left on device"),
    ).not.toHaveLength(0);
    expect(
      await disksAfterFailure(chatId, "There is not enough space on the disk."),
    ).not.toHaveLength(0);
  });

  it("names none for a failure on a disk with room", async () => {
    expect(await disksAfterFailure(chatId, "boom")).toEqual([]);
  });
});

describe("diskSpaceModelNote", () => {
  it("states the space each way", () => {
    expect(
      diskSpaceModelNote({
        disks: [
          { ...disk(3.24), low: true },
          { ...disk(12), folder: "/files", low: false, total: 2048 * GB },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The disk holding \`/work\` is low on space: 3.2 GB free of 500 GB.
      The disk holding \`/files\` has room again: 12 GB free of 2.0 TB.
      </instrument-system-note>"
    `);
  });
});
