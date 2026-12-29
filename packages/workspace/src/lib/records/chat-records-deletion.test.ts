import fs from "node:fs/promises";
import path from "node:path";
import { withResolvers } from "radashi";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { withTestRecords } from "../../test/helpers/with-test-records";
import { isDeleted } from "./deletion";
import { logFileName, settingsFileName } from "./file-names";
import { foldChatInFolder } from "./fold-folder";
import * as openLogs from "./open-log";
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

vi.mock("./open-log", { spy: true });

const chatSession = sessionId(1);

let now = at(100);
const onError = vi.fn<(error: unknown) => void>();
const records = withTestRecords({
  device: DEVICE_A,
  now: () => now,
  onError,
});

beforeEach(async () => {
  now = at(100);
  onError.mockReset();
  await records.service.startSession(CHAT, {
    createdAt: at(0),
    id: chatSession,
  });
  await records.service.appendMessage(
    CHAT,
    userMessage(chatSession, messageId(1), at(1)),
  );
});

/** The chat's own session as every build that reads the folder has it. */
async function own() {
  const { sessions } = await foldChatInFolder(records.dirOf(CHAT));
  const session = sessions.find(({ id }) => id === chatSession);
  if (!session) {
    throw new Error("No session in the folder");
  }
  return session;
}

/** The records of one type in this device's files, as they are in them. */
async function written(t: string) {
  const dir = records.dirOf(CHAT);
  const lines: unknown[] = [];
  for (const name of (await fs.readdir(dir)).toSorted()) {
    if (name.includes(DEVICE_A)) {
      const text = await fs.readFile(path.join(dir, name), "utf8");
      lines.push(
        ...text
          .trim()
          .split("\n")
          .map((each) => JSON.parse(each)),
      );
    }
  }
  return lines.filter(
    (line) => typeof line === "object" && line && "t" in line && line.t === t,
  );
}

/** Another computer's message arriving in its own log of the chat. */
async function messageFromElsewhere(n: number) {
  await fs.writeFile(
    path.join(records.dirOf(CHAT), logFileName(chatSession, DEVICE_B, 1)),
    recordLine(header(0, { device: DEVICE_B, id: chatSession })) +
      recordLine(
        messageRecord(1, userMessage(chatSession, messageId(n), at(n))),
      ),
  );
}

/** What an older build wrote at the end of this device's log, set aside as a copy of it. */
async function setAside(messages: readonly number[]) {
  const file = path.join(
    records.dirOf(CHAT),
    logFileName(chatSession, DEVICE_A),
  );
  const log = await fs.readFile(file, "utf8");
  const next = log.trim().split("\n").length;
  const lines = messages.map((n, index) =>
    recordLine(
      messageRecord(
        next + index,
        userMessage(chatSession, messageId(n), at(n)),
      ),
    ),
  );
  await fs.writeFile(
    file.replace(".jsonl", "-aside-a1b2.jsonl"),
    log + lines.join(""),
  );
}

/** Holds the next log this device opens until `release`; `opening` resolves once it is being opened. */
function holdNextLog() {
  const opening = withResolvers<void>();
  const released = withResolvers<void>();
  vi.mocked(openLogs.openLog).mockImplementationOnce(async (options) => {
    opening.resolve();
    await released.promise;
    const actual = await vi.importActual<typeof openLogs>("./open-log");
    return actual.openLog(options);
  });
  return { opening: opening.promise, release: () => released.resolve() };
}

describe("ChatRecords.deleted", () => {
  it("deletes the chat, archived as well for older builds", async () => {
    await records.service.deleted(CHAT, chatSession);

    expect(isDeleted(await own())).toBe(true);
    expect(await written("set")).toMatchObject([
      { at: at(100).toISOString(), field: "archived", value: true },
    ]);
    expect(await written("delete")).toMatchObject([
      { archived: { at: at(100).toISOString(), wrote: true } },
    ]);
  });

  it("names the line of a chat the person had archived, and writes none", async () => {
    await records.service.setting(CHAT, chatSession, {
      field: "archived",
      value: true,
    });
    now = at(200);
    await records.service.deleted(CHAT, chatSession);

    expect(await written("set")).toHaveLength(1);
    expect(await written("delete")).toMatchObject([
      { archived: { at: at(100).toISOString(), wrote: false } },
    ]);
  });

  it("archives past a line from a computer whose clock is ahead", async () => {
    now = at(5000);
    for (const value of [true, false]) {
      await records.service.setting(CHAT, chatSession, {
        field: "archived",
        value,
      });
    }
    now = at(200);
    await records.service.deleted(CHAT, chatSession);

    expect(isDeleted(await own())).toBe(true);
  });

  it("had read what another computer's file had brought by then", async () => {
    await records.service.read(CHAT);
    await messageFromElsewhere(2);
    await records.service.deleted(CHAT, chatSession);

    expect(isDeleted(await own())).toBe(true);
  });

  it("had read a message of its own still being written", async () => {
    await records.service.close(CHAT);
    const { release } = holdNextLog();
    const sent = records.service.appendMessage(
      CHAT,
      userMessage(chatSession, messageId(3), at(3)),
    );
    await messageFromElsewhere(2);
    const deleting = records.service.deleted(CHAT, chatSession);
    await records.service.catchUp(CHAT);
    release();
    await Promise.all([sent, deleting]);

    expect((await own()).messages).toHaveLength(3);
    expect(isDeleted(await own())).toBe(true);
  });

  it("had read what an older build wrote past the end of its log", async () => {
    await setAside([2, 3, 4]);
    await records.service.catchUp(CHAT);
    await records.service.deleted(CHAT, chatSession);

    expect((await own()).messages).toHaveLength(4);
    expect(isDeleted(await own())).toBe(true);
  });

  it("does not hide what this computer says after another deletes the chat with such lines read", async () => {
    await setAside([2, 3, 4]);
    await records.service.catchUp(CHAT);
    await fs.writeFile(
      path.join(records.dirOf(CHAT), logFileName(chatSession, DEVICE_B)),
      recordLine(header(0, { device: DEVICE_B, id: chatSession })) +
        recordLine({
          archived: { at: at(5), wrote: true },
          at: at(5),
          read: { [DEVICE_A]: 4 },
          seq: 1,
          t: "delete",
        }),
    );
    expect(isDeleted(await own())).toBe(true);
    await records.service.appendMessage(
      CHAT,
      userMessage(chatSession, messageId(6), at(6)),
    );

    expect(isDeleted(await own())).toBe(false);
  });

  it("had not read a message that comes in before its line is written", async () => {
    await records.service.close(CHAT);
    const { opening, release } = holdNextLog();
    const deleting = records.service.deleted(CHAT, chatSession);
    await opening;
    await messageFromElsewhere(2);
    await records.service.catchUp(CHAT);
    release();
    await deleting;

    expect((await own()).messages).toHaveLength(2);
    expect(isDeleted(await own())).toBe(false);
  });

  it("rejects where its line cannot be written, and leaves the chat as it was", async () => {
    await records.service.close(CHAT);
    vi.mocked(openLogs.openLog).mockRejectedValueOnce(new Error("disk full"));

    await expect(records.service.deleted(CHAT, chatSession)).rejects.toThrow(
      "disk full",
    );
    expect(isDeleted(await own())).toBe(false);
    expect(await written("set")).toEqual([]);
  });

  it("deletes the chat where only the older builds' line cannot be written", async () => {
    vi.mocked(openLogs.openSettingsFile).mockRejectedValueOnce(
      new Error("disk full"),
    );
    await records.service.deleted(CHAT, chatSession);

    expect(isDeleted(await own())).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("ChatRecords.putBack", () => {
  it("lists the chat again, not archived on any build", async () => {
    await records.service.deleted(CHAT, chatSession);
    await records.service.putBack(CHAT, chatSession);

    expect(isDeleted(await own())).toBe(false);
    // As a build that reads neither record has it: its settings lines alone.
    expect(await written("set")).toMatchObject([
      { at: at(100).toISOString(), value: true },
      { at: new Date(at(100).getTime() + 1).toISOString(), value: false },
    ]);
  });

  it("leaves a chat the person had archived in the archive", async () => {
    await records.service.setting(CHAT, chatSession, {
      field: "archived",
      value: true,
    });
    await records.service.deleted(CHAT, chatSession);
    await records.service.putBack(CHAT, chatSession);

    const session = await own();
    expect(isDeleted(session)).toBe(false);
    expect(session.settings.archived?.value).toBe(true);
  });

  it("unarchives past the line of a delete that has yet to arrive", async () => {
    await fs.writeFile(
      path.join(records.dirOf(CHAT), logFileName(chatSession, DEVICE_B, 1)),
      recordLine(header(0, { device: DEVICE_B, id: chatSession })) +
        recordLine({
          t: "delete",
          archived: { at: at(9000), wrote: true },
          at: at(9000),
          read: { [DEVICE_A]: 1 },
          seq: 1,
        }),
    );
    expect(isDeleted(await own())).toBe(true);
    await records.service.putBack(CHAT, chatSession);

    const dir = records.dirOf(CHAT);
    await fs.writeFile(
      path.join(dir, settingsFileName(DEVICE_B)),
      recordLine({
        t: "set",
        at: at(9000),
        device: DEVICE_B,
        field: "archived",
        seq: 0,
        session: chatSession,
        value: true,
      }),
    );
    expect((await written("set")).at(-1)).toMatchObject({
      at: new Date(at(9000).getTime() + 1).toISOString(),
      value: false,
    });
    expect(isDeleted(await own())).toBe(false);
  });

  it("can be deleted again", async () => {
    await records.service.deleted(CHAT, chatSession);
    await records.service.putBack(CHAT, chatSession);
    await records.service.deleted(CHAT, chatSession);

    expect(isDeleted(await own())).toBe(true);
  });
});

describe("ChatRecords.finishDelete", () => {
  it("writes the line the delete names where it never was, and once", async () => {
    await records.service.deleted(CHAT, chatSession);
    const settings = path.join(records.dirOf(CHAT), settingsFileName(DEVICE_A));
    await records.service.close(CHAT);
    await fs.rm(settings);
    now = at(200);

    await records.service.finishDelete(CHAT, chatSession);
    await records.service.finishDelete(CHAT, chatSession);

    expect(await written("set")).toMatchObject([
      { at: at(100).toISOString(), field: "archived", value: true },
    ]);
    expect(isDeleted(await own())).toBe(true);
  });
});
