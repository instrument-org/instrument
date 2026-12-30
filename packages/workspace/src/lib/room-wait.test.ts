import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { fillDisk } from "../test/helpers/full-disk";
import { withTestRecords } from "../test/helpers/with-test-records";
import { logFileName } from "./records/file-names";
import {
  at,
  CHAT,
  DEVICE_A,
  messageId,
  partId,
  sessionId,
  textPart,
  userMessage,
} from "./records/test-records";
import { readLog } from "./records/read-records";
import {
  holdSavesForRoom,
  letSavesFail,
  roomToSave,
  waitsForRoom,
} from "./room-wait";

const records = withTestRecords({ device: DEVICE_A, roomToSave });
const session = sessionId(1);

beforeEach(async () => {
  await records.service.startSession(CHAT, { createdAt: at(0), id: session });
});

afterEach(() => {
  letSavesFail(session);
  vi.useRealTimers();
});

function send(n: number, words: string) {
  return records.service.appendMessageWithParts(CHAT, {
    ...userMessage(session, messageId(n), at(n)),
    parts: [textPart(session, messageId(n), partId(n), words, at(n))],
  });
}

async function seqsInFile() {
  const file = path.join(records.dirOf(CHAT), logFileName(session, DEVICE_A));
  const read = readLog(await fs.readFile(file));
  if (read.kind !== "read") {
    throw new Error("The log did not read");
  }
  return {
    seqs: read.records.map(({ record }) => `${record.t} ${record.seq}`),
    skipped: read.skipped,
  };
}

it("keeps what a running turn could not save, and saves it in order once there is room", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  holdSavesForRoom(session);
  // Room for part of the first: a write cut short is a full disk too.
  const makeRoom = await fillDisk(records.dir, 1000);
  const first = send(1, "Water the beds. ".repeat(200));
  await vi.waitFor(() => {
    expect(waitsForRoom(session)).toBe(true);
  });
  const second = send(2, "Weed them too.");

  const { chat } = await records.service.read(CHAT);
  expect(chat.sessions[0]?.messages.map(({ id }) => id)).toEqual([
    messageId(1),
    messageId(2),
  ]);

  // Still full at the next try.
  await vi.advanceTimersByTimeAsync(6000);
  expect(waitsForRoom(session)).toBe(true);
  expect((await seqsInFile()).seqs).toEqual(["session 0"]);

  makeRoom();
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    expect(waitsForRoom(session)).toBe(false);
  });
  await Promise.all([first, second]);
  expect(await seqsInFile()).toEqual({
    seqs: ["session 0", "message 1", "part 2", "message 3", "part 4"],
    skipped: 0,
  });
});

it("fails what waits as the turn is stopped, and anything after it at once", async () => {
  holdSavesForRoom(session);
  const makeRoom = await fillDisk(records.dir);
  const waiting = send(1, "Water the beds.").then(
    () => "saved",
    () => "failed",
  );
  await vi.waitFor(() => {
    expect(waitsForRoom(session)).toBe(true);
  });
  letSavesFail(session);
  expect(await waiting).toBe("failed");
  await expect(send(2, "Weed them too.")).rejects.toThrow("space");

  makeRoom();
  await send(3, "And the path.");
  const { chat } = await records.service.read(CHAT);
  expect(chat.sessions[0]?.messages.map(({ id }) => id)).toEqual([
    messageId(3),
  ]);
});
