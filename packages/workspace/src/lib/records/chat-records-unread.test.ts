import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

import { withTestRecords } from "../../test/helpers/with-test-records";
import { logFileName } from "./file-names";
import { recordLine } from "./record";
import {
  at,
  CHAT,
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  messageRecord,
  sessionId,
  userMessage,
} from "./test-records";

const onUnread = vi.fn();
const records = withTestRecords({ device: DEVICE_A, onUnread });

const SESSION = sessionId(1);
const MESSAGE = recordLine(
  messageRecord(1, userMessage(SESSION, messageId(1), at(1))),
);

beforeEach(() => {
  onUnread.mockClear();
});

/** Writes another device's log of the chat with `first` as its first line, and opens and reads the chat twice. */
async function readLogStarting(first: string) {
  await records.service.startSession(CHAT, { createdAt: at(0), id: SESSION });
  const name = logFileName(SESSION, DEVICE_B);
  await fs.writeFile(path.join(records.dirOf(CHAT), name), first + MESSAGE);
  for (let reads = 0; reads < 2; reads++) {
    await records.service.close(CHAT);
    await records.service.read(CHAT);
  }
  return name;
}

it("tells once of a log whose header is damaged, and names no chat in the error", async () => {
  const name = await readLogStarting("\0\0\0\0\n");

  expect(onUnread).toHaveBeenCalledExactlyOnceWith(
    new Error(`Chat records: ${name} was not read, no-session-header`),
    CHAT,
  );
});

it("says nothing of a header another build wrote in a shape of its own", async () => {
  await readLogStarting(
    recordLine(header(0, { device: DEVICE_B, id: SESSION })).replace(
      /"format":\d+/,
      '"format":"later"',
    ),
  );

  expect(onUnread).not.toHaveBeenCalled();
});
