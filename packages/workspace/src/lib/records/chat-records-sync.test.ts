import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { withTestRecords } from "../../test/helpers/with-test-records";
import { type SettingChange } from "./chat-records";
import { isDeleted, type SeqsRead } from "./deletion";
import { logFileName, logStem, settingsFileName } from "./file-names";
import { foldChat } from "./fold";
import { type LogRecord, recordLine } from "./record";
import { createRandom, type Random } from "./seeded-random";
import {
  at,
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  messageRecord,
  partId,
  sessionId,
  textPart,
  userMessage,
} from "./test-records";

/**
 * Property test of a chat held in memory against its files: this device
 * writes settings and messages, another device's lines arrive in pieces of
 * any size, and catch-ups run at any moment between them, all interleaved
 * by a seeded random. Once everything lands, the held chat is what a fold of
 * its files from scratch says, and no fold reported a line it lost. A
 * failure names its seed; `CHAT_RECORDS_SYNC_SEEDS` runs more of them.
 */

const SEEDS = Number(process.env.CHAT_RECORDS_SYNC_SEEDS ?? 30);

/** How many catch-ups run at once, at most. */
const IN_FLIGHT = 4;

const errors: unknown[] = [];
const records = withTestRecords({
  device: DEVICE_A,
  onError: (error) => {
    errors.push(error);
  },
});

/** Lets a few turns of the event loop pass, so the actors interleave. */
function turns(random: Random): Promise<void> {
  let waited = Promise.resolve();
  for (let turn = random.int(0, 3); turn > 0; turn--) {
    waited = waited.then(
      () =>
        new Promise<void>((resolve) => {
          setImmediate(resolve);
        }),
    );
  }
  return waited;
}

const SETTINGS: (() => SettingChange)[] = [
  () => ({ field: "project", value: "top_01M323608Y5YP6NT3WK8WFHNGH" }),
  () => ({
    field: "model",
    value:
      "openai/gpt-6.2-sol?provider=chatgpt-account&providerConfigId=01M5W5ZTKDBPHB0YNFAW3VG5F6",
  }),
  () => ({ field: "choice", value: null }),
  () => ({ field: "starred", value: true }),
  () => ({ field: "unread", value: "new" }),
  () => ({ field: "unread", value: null }),
];

function deleted(seq: number, read: SeqsRead = {}): LogRecord {
  return {
    t: "delete",
    seq,
    at: at(101),
    archived: { at: at(101), wrote: true },
    read,
  };
}

/** Runs one seed, and answers whether the chat ends up deleted. */
async function run(seed: number): Promise<boolean> {
  const random = createRandom(seed);
  const { service } = records;
  const chatId = ChatIdSchema.parse(`chat-records-sync-${seed}`);
  const session = sessionId(1);
  await service.startSession(chatId, { createdAt: at(0), id: session });
  const release = random.chance(0.5) ? await service.open(chatId) : undefined;
  const dir = records.dirOf(chatId);

  const ownSettings = (async () => {
    for (let step = 0; step < random.int(1, 8); step++) {
      await turns(random);
      await service.setting(chatId, session, random.pick(SETTINGS)());
    }
  })();

  const ownMessages = (async () => {
    for (let n = 1; n <= random.int(0, 4); n++) {
      await turns(random);
      const id = messageId(n);
      await service.appendMessage(chatId, userMessage(session, id, at(n)));
      await service.appendPart(
        chatId,
        textPart(session, id, partId(n), `from a ${n}`, at(n)),
      );
    }
  })();

  // What the other device had read of the logs before its second.
  const read = {
    [logStem(DEVICE_A, 1)]: random.int(0, 8),
    [logStem(DEVICE_B, 1)]: 3,
  };
  // Another device's settings and log, appended a few bytes at a time, so
  // a catch-up can find a line half there.
  const otherLines = new Map<string, string>([
    [
      settingsFileName(DEVICE_B),
      [0, 1, 2]
        .map((seq) =>
          recordLine({
            t: "set",
            seq,
            at: at(10 + seq),
            session,
            field: "title",
            value: { auto: true, text: `title ${seq}` },
            device: DEVICE_B,
          }),
        )
        .join(""),
    ],
    [
      logFileName(session, DEVICE_B),
      [
        recordLine(header(0, { chat: chatId, device: DEVICE_B, id: session })),
        recordLine(
          messageRecord(1, userMessage(session, messageId(100), at(100))),
        ),
        recordLine(deleted(2)),
        recordLine({ t: "putBack", seq: 3, at: at(101) }),
      ].join(""),
    ],
    [
      logFileName(session, DEVICE_B, 2),
      [
        recordLine(
          header(0, {
            chat: chatId,
            continues: read,
            device: DEVICE_B,
            id: session,
          }),
        ),
        recordLine(deleted(1, read)),
      ].join(""),
    ],
  ]);
  const other = (async () => {
    for (const [name, text] of random.shuffle([...otherLines])) {
      const bytes = Buffer.from(text);
      let written = 0;
      while (written < bytes.length) {
        await turns(random);
        const next = Math.min(bytes.length, written + random.int(1, 90));
        await fs.appendFile(
          path.join(dir, name),
          bytes.subarray(written, next),
        );
        written = next;
      }
    }
  })();

  // Catch-ups for as long as anything writes, as a watch's looks come while
  // the app writes, each at a moment the seed picks.
  let writing = true;
  const catchUps: Promise<unknown>[] = [];
  const looks = (async () => {
    while (writing) {
      catchUps.push(service.catchUp(chatId));
      // A few in flight at once, as a watch's are: unbounded, they queue for
      // the disk ahead of the writes they wait on, and on a slow disk (Windows
      // CI) never stop.
      await catchUps.at(-IN_FLIGHT);
      await turns(random);
    }
  })();

  await Promise.all([ownSettings, ownMessages, other]);
  writing = false;
  await looks;
  await Promise.all(catchUps);
  await service.landed(chatId);
  await service.catchUp(chatId);

  const held = (await service.read(chatId)).chat;
  const files = await Promise.all(
    (await fs.readdir(dir)).map(async (name) => ({
      bytes: await fs.readFile(path.join(dir, name)),
      name,
    })),
  );
  const folded = foldChat(files);
  expect(held).toEqual(folded);
  release?.();
  return folded.sessions.some((each) => isDeleted(each));
}

describe("a chat held in memory, against its files", () => {
  it("comes to what its files hold, however writes, arrivals and catch-ups interleave", async () => {
    const answers = new Set<boolean>();
    for (let seed = 1; seed <= SEEDS; seed++) {
      errors.length = 0;
      try {
        answers.add(await run(seed));
        expect(errors).toEqual([]);
      } catch (error) {
        if (error instanceof Error) {
          error.message = `seed ${seed}: ${error.message}`;
        }
        throw error;
      }
    }
    // The other device's delete had read all of some chats and not of others.
    expect(answers.size).toBe(2);
  });
});
