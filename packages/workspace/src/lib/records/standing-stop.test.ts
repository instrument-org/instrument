import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChatRecords } from "./chat-records";
import { type DeviceId } from "./device-id";
import { sessionOf } from "./session-of";
import {
  at,
  CHAT,
  DEVICE_A,
  DEVICE_B,
  DEVICE_C,
  messageId,
  sessionId,
  userMessage,
} from "./test-records";

/**
 * Two computers each ran a turn of one chat, and the first writes its stop
 * only once the second's turn has begun: it was asleep, or its records were
 * slow to arrive.
 */

const SESSION = sessionId(1);

let chatsDir = "";
const opened: ChatRecords[] = [];

function records(device: DeviceId) {
  const made = new ChatRecords({
    app: "0.0.0-test",
    device,
    dirOf: (chatId) => path.join(chatsDir, chatId),
    fsync: false,
  });
  opened.push(made);
  return made;
}

beforeEach(async () => {
  chatsDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "standing-stop-")),
  );
});

afterEach(async () => {
  await Promise.all(opened.splice(0).map((each) => each.dispose()));
  await fs.rm(chatsDir, { force: true, recursive: true });
});

/** The first computer's turn, then the second's, each from a message of the person's. */
async function twoTurns() {
  const first = records(DEVICE_A);
  const second = records(DEVICE_B);
  await first.startSession(CHAT, { createdAt: at(0), id: SESSION });
  await first.appendMessage(CHAT, userMessage(SESSION, messageId(1), at(1)));
  await second.catchUp(CHAT);
  await second.appendMessage(CHAT, userMessage(SESSION, messageId(2), at(5)));
  await first.catchUp(CHAT);
  return { first, second };
}

async function readBy(device: DeviceId) {
  const { chat } = await records(device).read(CHAT);
  const session = chat.sessions[0];
  if (!session) throw new Error("The chat has no session");
  return {
    stoppedBy: sessionOf(session).stoppedBy,
    stoppedAt: session.stopped?.at,
  };
}

describe("a stop written after another computer's turn began", () => {
  it("leaves that computer's turn as it was, on every device", async () => {
    const { first } = await twoTurns();

    await first.stopped(CHAT, SESSION, "person", at(9));

    for (const device of [DEVICE_A, DEVICE_B, DEVICE_C]) {
      expect(await readBy(device)).toEqual({});
    }
  });

  it("leaves that computer's own stop standing", async () => {
    const { first, second } = await twoTurns();
    await second.stopped(CHAT, SESSION, "person", at(7));

    await first.stopped(CHAT, SESSION, "app", at(9));

    expect(await readBy(DEVICE_C)).toEqual({
      stoppedAt: at(7),
      stoppedBy: "person",
    });
  });

  it("still marks a chat stopped whose question another computer's turn left", async () => {
    const { first } = await twoTurns();

    await first.stopped(CHAT, SESSION, "person", at(9), { endsTurn: false });

    expect(await readBy(DEVICE_C)).toEqual({
      stoppedAt: at(9),
      stoppedBy: "person",
    });
  });
});
