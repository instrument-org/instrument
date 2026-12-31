import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type DeviceAsk, deviceAskStates } from "../../schemas/device-ask";
import { ChatRecords } from "./chat-records";
import { type DeviceId } from "./device-id";
import { logFileName } from "./file-names";
import { foldChat } from "./fold";
import { type LogRecord, recordLine } from "./record";
import {
  at,
  CHAT,
  DEVICE_A,
  DEVICE_B,
  DEVICE_C,
  header,
  messageId,
  sessionId,
  userMessage,
} from "./test-records";

/**
 * One device asks another to do something in a chat (`deviceAsk`) and the
 * device it names answers (`deviceAnswer`): every device folding the same
 * files, however a sync engine delivered them, agrees on where the ask
 * stands, and only the named device's answer counts.
 */

const CHAT_SESSION = sessionId(1);
const TASK = sessionId(2);

const ASK: DeviceAsk = {
  at: at(2),
  device: DEVICE_B,
  from: DEVICE_A,
  id: "ask-1",
  kind: "task",
  task: {
    brief: "Turn off Slack sounds.",
    forkedAt: messageId(1),
    handle: "t1",
    session: TASK,
    title: "Turn off Slack sounds",
  },
};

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
    await fs.mkdtemp(path.join(os.tmpdir(), "device-asks-")),
  );
});

afterEach(async () => {
  await Promise.all(opened.splice(0).map((each) => each.dispose()));
  await fs.rm(chatsDir, { force: true, recursive: true });
});

async function statesOn(reader: ChatRecords) {
  await reader.catchUp(CHAT);
  const { chat } = await reader.read(CHAT);
  const session = chat.sessions.find(({ id }) => id === CHAT_SESSION);
  return deviceAskStates(
    session?.deviceAsks ?? [],
    session?.deviceAnswers ?? [],
  ).map(({ ask, status }) => ({ id: ask.id, status }));
}

describe("an ask between devices", () => {
  it("reads as taken on every device once the named device answers", async () => {
    const asker = records(DEVICE_A);
    const runner = records(DEVICE_B);
    await asker.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION });
    await asker.appendMessage(
      CHAT,
      userMessage(CHAT_SESSION, messageId(1), at(1)),
    );
    await asker.deviceAsk(CHAT, CHAT_SESSION, ASK);
    await runner.read(CHAT);
    await runner.catchUp(CHAT);
    expect(await statesOn(runner)).toEqual([
      { id: "ask-1", status: "pending" },
    ]);

    await runner.deviceAnswer(CHAT, CHAT_SESSION, {
      ask: "ask-1",
      result: "taken",
    });
    // A withdrawal that reaches the asker after the answer was written
    // comes too late to stop it.
    await asker.deviceAsk(CHAT, CHAT_SESSION, { ...ASK, withdrawn: true });

    for (const reader of [asker, runner]) {
      expect(await statesOn(reader)).toEqual([
        { id: "ask-1", status: "taken" },
      ]);
    }
  });

  it("ignores an answer from a device the ask does not name", async () => {
    const asker = records(DEVICE_A);
    const other = records(DEVICE_C);
    await asker.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION });
    await asker.deviceAsk(CHAT, CHAT_SESSION, ASK);
    await other.read(CHAT);
    await other.catchUp(CHAT);
    await other.deviceAnswer(CHAT, CHAT_SESSION, {
      ask: "ask-1",
      result: "taken",
    });
    expect(await statesOn(asker)).toEqual([{ id: "ask-1", status: "pending" }]);
  });
  it("carries the newest word of the device it names that it is done, and no other device's", async () => {
    const asker = records(DEVICE_A);
    const runner = records(DEVICE_B);
    const other = records(DEVICE_C);
    await asker.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION });
    await asker.deviceAsk(CHAT, CHAT_SESSION, ASK);
    for (const each of [runner, other]) {
      await each.read(CHAT);
      await each.catchUp(CHAT);
    }
    await runner.deviceAnswer(CHAT, CHAT_SESSION, {
      ask: "ask-1",
      result: "taken",
    });
    for (const how of ["failed", "finished"]) {
      await runner.deviceDone(CHAT, CHAT_SESSION, { ask: "ask-1", how });
    }
    // More of them than the runner wrote lines, so its last is the last of all.
    for (let written = 0; written < 5; written++) {
      await other.deviceDone(CHAT, CHAT_SESSION, {
        ask: "ask-1",
        how: "moved",
      });
    }

    await asker.catchUp(CHAT);
    const { chat } = await asker.read(CHAT);
    const session = chat.sessions.find(({ id }) => id === CHAT_SESSION);
    expect(
      deviceAskStates(
        session?.deviceAsks ?? [],
        session?.deviceAnswers ?? [],
        session?.deviceDones,
      ),
    ).toMatchObject([
      { done: { device: DEVICE_B, how: "finished" }, status: "taken" },
    ]);
  });

  it("lists asks in the order asked after a relaunch, when a later log of the asker sorts first by name", async () => {
    const asker = records(DEVICE_A);
    const runner = records(DEVICE_B);
    await asker.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION });
    await asker.deviceAsk(CHAT, CHAT_SESSION, ASK);
    await runner.read(CHAT);
    await runner.catchUp(CHAT);
    await runner.deviceAnswer(CHAT, CHAT_SESSION, {
      ask: "ask-1",
      result: "taken",
    });
    // Having read the runner's log, the asker goes on in a second one.
    await asker.catchUp(CHAT);
    await asker.close(CHAT);
    await asker.deviceAsk(CHAT, CHAT_SESSION, {
      ...ASK,
      at: at(3),
      id: "ask-2",
    });
    expect(
      (await fs.readdir(path.join(chatsDir, CHAT))).filter((name) =>
        name.includes(DEVICE_A),
      ),
    ).toHaveLength(2);

    expect(await statesOn(records(DEVICE_A))).toEqual([
      { id: "ask-1", status: "taken" },
      { id: "ask-2", status: "pending" },
    ]);
  });
});

describe("an ask as a sync engine delivers it", () => {
  function file(device: DeviceId, lines: LogRecord[], copy = "") {
    const name = logFileName(CHAT_SESSION, device).replace(
      ".jsonl",
      `${copy}.jsonl`,
    );
    return {
      bytes: new TextEncoder().encode(lines.map(recordLine).join("")),
      name,
    };
  }

  const asked = file(DEVICE_A, [
    header(0, { device: DEVICE_A, id: CHAT_SESSION }),
    { ask: ASK, at: at(2), seq: 1, t: "deviceAsk" },
  ]);
  const answered = file(DEVICE_B, [
    header(0, { device: DEVICE_B, id: CHAT_SESSION }),
    {
      ask: "ask-1",
      at: at(3),
      result: "refused",
      reason: "expired",
      seq: 1,
      t: "deviceAnswer",
    },
    // A second answer from the same device never overturns the first.
    { ask: "ask-1", at: at(4), result: "taken", seq: 2, t: "deviceAnswer" },
  ]);

  function states(files: ReturnType<typeof file>[]) {
    const session = foldChat(files).sessions.find(
      ({ id }) => id === CHAT_SESSION,
    );
    return deviceAskStates(
      session?.deviceAsks ?? [],
      session?.deviceAnswers ?? [],
    ).map(({ ask, status, ...rest }) => ({
      id: ask.id,
      reason: "reason" in rest ? rest.reason : undefined,
      status,
    }));
  }

  const refused = [{ id: "ask-1", reason: "expired", status: "refused" }];

  it.each([
    ["the ask first", [asked, answered]],
    ["the answer first", [answered, asked]],
    [
      "the answer twice, once as a conflict copy",
      [
        answered,
        asked,
        file(
          DEVICE_B,
          [
            header(0, { device: DEVICE_B, id: CHAT_SESSION }),
            {
              ask: "ask-1",
              at: at(3),
              result: "refused",
              reason: "expired",
              seq: 1,
              t: "deviceAnswer",
            },
          ],
          " 2",
        ),
      ],
    ],
  ])("converges with %s", (_order, files) => {
    expect(states(files)).toEqual(refused);
  });

  it("reads an answer with no ask yet as nothing", () => {
    expect(states([answered])).toEqual([]);
  });

  it("reads an ask whose payload holds a value a newer build added", () => {
    const newer = {
      bytes: new TextEncoder().encode(
        [
          header(0, { device: DEVICE_A, id: CHAT_SESSION }),
          {
            ask: {
              ...ASK,
              id: "ask-stop",
              kind: "stop",
              stop: { by: "schedule", session: TASK },
              task: undefined,
            },
            at: at(2),
            seq: 1,
            t: "deviceAsk",
          },
          {
            ask: {
              ...ASK,
              id: "ask-turn",
              kind: "turn",
              task: undefined,
              turn: { choice: { kind: "fastest" }, message: messageId(1) },
            },
            at: at(2),
            seq: 2,
            t: "deviceAsk",
          },
        ]
          .map((line) => `${JSON.stringify(line)}\n`)
          .join(""),
      ),
      name: logFileName(CHAT_SESSION, DEVICE_A),
    };
    expect(states([newer])).toEqual([
      { id: "ask-stop", reason: undefined, status: "pending" },
      { id: "ask-turn", reason: undefined, status: "pending" },
    ]);
  });
});
