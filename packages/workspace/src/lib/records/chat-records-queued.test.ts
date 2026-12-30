import fs from "node:fs/promises";
import path from "node:path";
import { noop, withResolvers } from "radashi";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { opensToAppend } from "../../test/helpers/opens-to-append";
import { publisher } from "../../rpc/publisher";
import { type StoreId } from "../../schemas/store-id";
import { withTestRecords } from "../../test/helpers/with-test-records";
import { type ChatRecords, type SettingChange } from "./chat-records";
import { isDeleted } from "./deletion";
import { type DeviceId } from "./device-id";
import { logFileName, settingsFileName } from "./file-names";
import { type FoldedSession } from "./fold";
import { foldChatInFolder } from "./fold-folder";
import * as cursors from "./own-log-cursors";
import { type LogRecord, recordLine } from "./record";
import { RecordWriter } from "./record-writer";
import { sessionOf } from "./session-of";
import { sessionTurns } from "./session-turns";
import {
  assistantMessage,
  at,
  CHAT,
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  messageRecord,
  partId,
  sessionId,
  textPart,
  toolPart,
  userMessage,
} from "./test-records";

vi.mock("./own-log-cursors", { spy: true });

/**
 * A read while a write is on its way to disk: what the chat's files say
 * once it lands, and what they say without it where it fails.
 */

const SESSION = sessionId(1);
const LOG = logFileName(SESSION, DEVICE_A);

/** A one-pixel PNG, as a tool returns an image. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

let seconds = 100;
const records = withTestRecords({
  device: DEVICE_A,
  now: () => at(seconds++),
});

const { open, readFile, rename } = fs;
let releaseAppends: () => void = noop;

afterEach(() => {
  releaseAppends();
  vi.restoreAllMocks();
});

beforeEach(async () => {
  seconds = 100;
  await records.service.startSession(CHAT, { createdAt: at(0), id: SESSION });
});

/**
 * Runs `before` ahead of each write to a file of this name, or of any: what
 * holds the write, or fails it.
 */
function onAppend(
  before: (write: { bytes: Uint8Array; name: string }) => Promise<void> | void,
): void {
  vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
    const handle = await open(file, ...rest);
    if (opensToAppend(rest[0])) {
      const name = path.basename(String(file));
      const write = handle.write.bind(handle);
      Object.defineProperty(handle, "write", {
        value: async (bytes: Uint8Array) => {
          await before({ bytes, name });
          return write(bytes);
        },
      });
    }
    return handle;
  });
}

/** Holds every append until `releaseAppends`. */
function holdAppends(): void {
  const held = withResolvers<void>();
  onAppend(() => held.promise);
  releaseAppends = held.resolve;
}

/** Fails the next append to a file of this name, half of its line written. */
function failNextAppend(name: string): void {
  let failed = false;
  onAppend(async (write) => {
    if (failed || write.name !== name) {
      return;
    }
    failed = true;
    await fs.appendFile(
      path.join(records.dirOf(CHAT), name),
      write.bytes.subarray(0, Math.floor(write.bytes.length / 2)),
    );
    throw new Error("No space left");
  });
}

async function read(id: StoreId.Session = SESSION): Promise<FoldedSession> {
  const { sessions } = (await records.service.read(CHAT)).chat;
  const session = sessions.find((each) => each.id === id);
  if (!session) {
    throw new Error(`The chat has no session ${id}`);
  }
  return session;
}

/** The chat as every build that reads its folder has it. */
function onDisk() {
  return foldChatInFolder(records.dirOf(CHAT));
}

const ids = (messages: readonly { id: StoreId.Message }[]) =>
  messages.map(({ id }) => id);

/** Messages the person sent, one each second. */
async function sent(service: ChatRecords, ...ns: number[]) {
  for (const n of ns) {
    await service.appendMessage(
      CHAT,
      userMessage(SESSION, messageId(n), at(n)),
    );
  }
}

/** Another computer's log of the chat, as it stands with these messages in it. */
function fromElsewhere(...ns: number[]) {
  return fs.writeFile(
    path.join(records.dirOf(CHAT), logFileName(SESSION, DEVICE_B)),
    [
      header(0, {
        continues: { [DEVICE_A]: 1 },
        device: DEVICE_B,
        id: SESSION,
      }),
      ...ns.map((n, index) =>
        messageRecord(
          index + 1,
          userMessage(SESSION, messageId(n), at(seconds++)),
        ),
      ),
    ]
      .map(recordLine)
      .join(""),
  );
}

/** Another computer's settings file of the chat, with this one setting. */
function settingFromElsewhere(change: SettingChange, when = at(50)) {
  return fs.writeFile(
    path.join(records.dirOf(CHAT), settingsFileName(DEVICE_B)),
    recordLine({
      ...change,
      at: when,
      device: DEVICE_B,
      seq: 0,
      session: SESSION,
      t: "set",
    }),
  );
}

function heardChanges() {
  const heard = vi.fn();
  onTestFinished(publisher.subscribe("record.changed", heard));
  return heard;
}

interface Queued {
  before?: (service: ChatRecords) => Promise<void>;
  name: string;
  reads: unknown;
  show: (session: FoldedSession) => unknown;
  write: (service: ChatRecords) => Promise<unknown>;
}

const EDIT: Pick<Queued, "before" | "write"> = {
  before: (service) => sent(service, 1, 2, 3),
  write: (service) =>
    service.retract(CHAT, SESSION, [messageId(2), messageId(3)], messageId(2)),
};

const QUEUED: Queued[] = [
  {
    name: "a title the app gave and then settled as the app's",
    reads: { appTitle: "Trip", titleByApp: true },
    show: (session) => ({
      appTitle: session.appTitle,
      titleByApp: sessionOf(session).titleByApp,
    }),
    write: (service) =>
      Promise.all(
        [true, false].map((auto) =>
          service.setting(CHAT, SESSION, {
            field: "title",
            value: { auto, text: "Trip" },
          }),
        ),
      ),
  },
  {
    before: (service) =>
      service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: false, text: "Theirs" },
      }),
    name: "the title the person gave, once the app gives another",
    reads: "Theirs",
    show: (session) => sessionOf(session).title,
    write: (service) =>
      service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: true, text: "The app's" },
      }),
  },
  {
    before: async (service) => {
      await settingFromElsewhere(
        { field: "title", value: { auto: false, text: "Theirs" } },
        at(5000),
      );
      await service.catchUp(CHAT);
    },
    name: "a rename over one from a computer whose clock is ahead",
    reads: "Mine",
    show: (session) => sessionOf(session).title,
    write: (service) =>
      service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: false, text: "Mine" },
      }),
  },
  {
    ...EDIT,
    name: "what an edited message was, as its earlier version",
    reads: [[messageId(2), [messageId(2), messageId(3)]]],
    show: ({ earlierVersions }) =>
      [...earlierVersions].map(([id, messages]) => [id, ids(messages)]),
  },
  {
    ...EDIT,
    name: "who wrote the messages an edit took out",
    reads: ids([1, 2, 3].map((n) => ({ id: messageId(n) }))),
    show: ({ writtenBy }) => [...writtenBy.keys()].toSorted(),
  },
  {
    before: (service) =>
      service.appendMessage(CHAT, {
        id: messageId(1),
        metadata: {
          agentName: "chat",
          createdAt: at(1),
          realRole: "system",
          sessionId: SESSION,
        },
        role: "session-context",
      }),
    name: "a baseline taken out, as one it replaced",
    reads: [messageId(1)],
    show: ({ replacedBaselines }) => ids(replacedBaselines),
    write: (service) => service.retract(CHAT, SESSION, [messageId(1)]),
  },
  {
    before: async (service) => {
      await sent(service, 1, 2, 3);
      await service.rollover(CHAT, SESSION, messageId(1), 1000);
      await service.rollover(CHAT, SESSION, messageId(3), 1000);
    },
    name: "the rollover before the one whose boundary an edit took out",
    reads: messageId(1),
    show: ({ rollover }) => rollover?.after,
    write: EDIT.write,
  },
  {
    before: async (service) => {
      await sent(service, 1, 2, 3);
      await EDIT.write(service);
    },
    name: "no rollover for one at a boundary already taken out",
    reads: undefined,
    show: ({ rollover }) => rollover?.after,
    write: (service) => service.rollover(CHAT, SESSION, messageId(3), 1000),
  },
  {
    before: async (service) => {
      await sent(service, 1);
      await service.appendMessage(
        CHAT,
        assistantMessage(SESSION, messageId(2), at(2), {
          finishReason: "unknown",
        }),
      );
      await service.retract(
        CHAT,
        SESSION,
        [messageId(1), messageId(2)],
        messageId(1),
      );
    },
    name: "nothing of a reply that ends after an edit took it out",
    reads: [],
    show: ({ messages }) => ids(messages),
    write: (service) =>
      service.appendMessage(
        CHAT,
        assistantMessage(SESSION, messageId(2), at(2), { finishedAt: at(3) }),
      ),
  },
  {
    before: async (service) => {
      await sent(service, 1);
      await fromElsewhere(2);
      await service.catchUp(CHAT);
    },
    name: "a message after another computer's as one that had read it",
    reads: { forked: false, messages: [1, 2, 3].map(messageId) },
    show: ({ forked, messages }) => ({ forked, messages: ids(messages) }),
    write: (service) => sent(service, 3),
  },
  {
    before: (service) => sent(service, 1),
    name: "a chat just deleted as deleted",
    reads: true,
    show: (session) => isDeleted(session),
    write: (service) => service.deleted(CHAT, SESSION),
  },
  {
    before: async (service) => {
      await sent(service, 1);
      await service.deleted(CHAT, SESSION);
    },
    name: "a chat just put back as not deleted",
    reads: false,
    show: (session) => isDeleted(session),
    write: (service) => service.putBack(CHAT, SESSION),
  },
  {
    before: (service) => sent(service, 1),
    name: "a turn just begun as at work",
    reads: ["atWork"],
    show: (session) =>
      sessionTurns({ sessions: [session] }, SESSION).map(
        ({ standing }) => standing,
      ),
    write: (service) =>
      service.turnBegan(CHAT, SESSION, { after: messageId(1) }),
  },
  {
    before: async (service) => {
      await sent(service, 1);
      await service.turnBegan(CHAT, SESSION, { after: messageId(1) });
    },
    name: "a turn just ended as over",
    reads: ["over"],
    show: (session) =>
      sessionTurns({ sessions: [session] }, SESSION).map(
        ({ standing }) => standing,
      ),
    write: (service) => service.turnEnded(CHAT, SESSION, "finished"),
  },
];

describe("a read of a write on its way to disk", () => {
  it.each(QUEUED)("has $name", async ({ before, reads, show, write }) => {
    const { service } = records;
    await before?.(service);
    holdAppends();
    const writing = write(service);
    await vi.waitFor(() => {
      expect(service.isWriting(CHAT)).toBe(true);
    });

    expect(show(await read())).toEqual(reads);
    releaseAppends();
    await writing;

    expect(show(await read())).toEqual(reads);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("has a session whose log is still being started", async () => {
    const { service } = records;
    holdAppends();
    const task = {
      createdAt: at(5),
      handle: "t1",
      id: sessionId(2),
      parent: SESSION,
      startedAs: "Look into it",
    };
    const writing = Promise.all([
      service.startSession(CHAT, task),
      service.appendMessage(CHAT, userMessage(task.id, messageId(9), at(9))),
    ]);
    const queued = await read(task.id);

    expect(queued).toMatchObject({ ...task, messages: [{ id: messageId(9) }] });
    releaseAppends();
    await writing;
    expect(await read(task.id)).toEqual(queued);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("has a log it only started read to its end", async () => {
    const { size } = await fs.stat(path.join(records.dirOf(CHAT), LOG));

    expect(records.service.readTo(CHAT)).toEqual(new Map([[LOG, size]]));
  });

  it("has a session asked to start twice as it first was", async () => {
    const { service } = records;
    const task = { createdAt: at(5), id: sessionId(2), parent: SESSION };
    await Promise.all([
      service.startSession(CHAT, task, {
        rollover: { after: messageId(1) },
      }),
      service.startSession(CHAT, task, {
        rollover: { after: messageId(2) },
      }),
    ]);

    expect((await read(task.id)).rollover?.after).toBe(messageId(1));
  });

  it("has no part to update where the message it is of was taken out or never came", async () => {
    const { service } = records;
    await sent(service, 1);
    for (const n of [1, 2]) {
      await service.appendPart(
        CHAT,
        textPart(SESSION, messageId(n), partId(n), "Hello", at(n)),
      );
    }
    await service.retract(CHAT, SESSION, [messageId(1)]);
    const updater = vi.fn();

    for (const n of [1, 2]) {
      await expect(
        service.updatePart(
          CHAT,
          { messageId: messageId(n), partId: partId(n), sessionId: SESSION },
          updater,
        ),
      ).resolves.toBeUndefined();
    }
    expect(updater).not.toHaveBeenCalled();
  });

  it("has the lines already queued for a log ahead of one queued once it is opened again", async () => {
    const { service } = records;
    const held = withResolvers<void>();
    let isHeld = false;
    onAppend(async ({ name }) => {
      if (name === LOG && !isHeld) {
        isHeld = true;
        await held.promise;
      }
    });
    const first = sent(service, 1);
    await vi.waitFor(() => {
      expect(isHeld).toBe(true);
    });
    // Another computer's setting changes the session, and starts no new log.
    await settingFromElsewhere({ field: "starred", value: true });
    await service.catchUp(CHAT);
    const second = sent(service, 2);
    // Longer than one that waited for nothing would take to be written.
    for (const value of ["one", "two", "three"]) {
      await service.setting(CHAT, SESSION, { field: "project", value });
    }
    held.resolve();
    await Promise.all([first, second]);

    expect(ids((await read()).messages)).toEqual([1, 2].map(messageId));
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("has a delete count a message sent just before it as read, in whichever log", async () => {
    const { service } = records;
    holdAppends();
    const message = sent(service, 1);
    // Has the delete go in this device's next log.
    await fromElsewhere(2);
    await service.catchUp(CHAT);
    const deleted = service.deleted(CHAT, SESSION);
    // Longer than a delete that waited for nothing would take to be queued.
    await service.catchUp(CHAT);
    await service.catchUp(CHAT);
    releaseAppends();
    await Promise.all([message, deleted]);

    expect(isDeleted(await read())).toBe(true);
  });

  it("has nothing of a record that would not read back, which is refused", async () => {
    const { service } = records;

    await expect(
      service.appendMessage(
        CHAT,
        userMessage(SESSION, messageId(1), new Date(Number.NaN)),
      ),
    ).rejects.toThrow("would not read back");
    expect(service.isWriting(CHAT)).toBe(false);
    expect((await read()).messages).toEqual([]);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("loads the image of a result whose file is not written yet", async () => {
    const { service } = records;
    await service.appendMessage(
      CHAT,
      assistantMessage(SESSION, messageId(1), at(1)),
    );
    const held = withResolvers<void>();
    vi.spyOn(fs, "rename").mockImplementation(async (...args) => {
      await held.promise;
      return rename(...args);
    });
    const writing = service.appendPart(
      CHAT,
      toolPart({
        createdAt: at(2),
        id: partId(2),
        message: messageId(1),
        more: { output: { image: { base64Data: PNG, mimeType: "image/png" } } },
        session: SESSION,
        state: "output-available",
      }),
    );
    const chat = await service.read(CHAT);
    const [name] =
      JSON.stringify(chat.chat.sessions[0]?.messages).match(
        /sha256-\w+\.png/,
      ) ?? [];

    expect(Buffer.from(await chat.load(name ?? "")).toString("base64")).toBe(
      PNG,
    );
    expect(
      Buffer.from(await chat.loadPromptly(name ?? "")).toString("base64"),
    ).toBe(PNG);
    held.resolve();
    await writing;
    expect(Buffer.from(await chat.load(name ?? "")).toString("base64")).toBe(
      PNG,
    );
  });
});

describe("a message written with its parts", () => {
  const withResults = (service: ChatRecords, ...createdAt: Date[]) =>
    service.appendMessageWithParts(CHAT, {
      ...assistantMessage(SESSION, messageId(1), at(1)),
      parts: createdAt.map((when, index) =>
        toolPart({
          createdAt: when,
          id: partId(index + 1),
          message: messageId(1),
          more: {
            output: {
              image: {
                base64Data: Buffer.from([index]).toString("base64"),
                mimeType: "image/png",
              },
            },
          },
          session: SESSION,
          state: "output-available",
        }),
      ),
    });

  it("is not in the log at all where the last of its images could not be stored", async () => {
    const { service } = records;
    let stored = 0;
    vi.spyOn(fs, "rename").mockImplementation((...args) =>
      ++stored === 2
        ? Promise.reject(new Error("No space left"))
        : rename(...args),
    );
    const writing = withResults(service, at(1), at(2));
    expect((await read()).messages[0]?.parts).toHaveLength(2);

    await expect(writing).rejects.toThrow("No space left");

    expect((await read()).messages).toEqual([]);
    expect((await onDisk()).sessions[0]?.messages).toEqual([]);
    await withResults(service, at(1), at(2));
    expect((await read()).messages[0]?.parts).toHaveLength(2);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("leaves the messages it takes the place of where it could not be stored", async () => {
    const { service } = records;
    await sent(service, 1, 2);
    failNextAppend(LOG);

    await expect(
      service.appendMessageWithParts(
        CHAT,
        { ...userMessage(SESSION, messageId(3), at(3)), parts: [] },
        { edited: messageId(1), messages: [messageId(1), messageId(2)] },
      ),
    ).rejects.toThrow("No space left");
    expect(ids((await read()).messages)).toEqual([messageId(1), messageId(2)]);

    await service.appendMessageWithParts(
      CHAT,
      { ...userMessage(SESSION, messageId(3), at(3)), parts: [] },
      { edited: messageId(1), messages: [messageId(1), messageId(2)] },
    );
    expect(ids((await read()).messages)).toEqual([messageId(3)]);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("is refused whole where a part of it would not read back", async () => {
    const { service } = records;

    await expect(
      withResults(service, at(1), new Date(Number.NaN)),
    ).rejects.toThrow("would not read back");

    expect((await read()).messages).toEqual([]);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  const more = recordLine(
    messageRecord(2, userMessage(SESSION, messageId(9), at(9))),
  );
  it.each<{ log: string; name: string; setUp: () => Promise<unknown> }>([
    {
      log: logFileName(SESSION, DEVICE_A, 2),
      name: "is started for it",
      setUp: () => fromElsewhere(9),
    },
    {
      log: LOG,
      name: "is opened again, with more in it than was read",
      setUp: async () => {
        await sent(records.service, 8);
        await settingFromElsewhere({ field: "starred", value: true });
        await fs.appendFile(path.join(records.dirOf(CHAT), LOG), more);
      },
    },
  ])(
    "is in a log that $name whole, or not at all where the disk had room for half",
    async ({ log, setUp }) => {
      const { service } = records;
      await setUp();
      await service.catchUp(CHAT);
      let isFull = true;
      vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
        const handle = await open(file, ...rest);
        const write = handle.write.bind(handle);
        return Object.defineProperty(handle, "write", {
          value: (bytes: Uint8Array) => {
            const isIt =
              isFull && Buffer.from(bytes).includes(`"${messageId(1)}"`);
            isFull &&= !isIt;
            // All but the end of the last line.
            return write(isIt ? bytes.subarray(0, -9) : bytes);
          },
        });
      });
      const others = ids((await read()).messages);
      const send = () => {
        const writing = withResults(service, at(1), at(2));
        writing.catch(noop);
        return { queued: service.read(CHAT), writing };
      };
      const first = send();
      expect((await first.queued).chat.sessions[0]?.messages).toContainEqual(
        expect.objectContaining({
          id: messageId(1),
          parts: [expect.anything(), expect.anything()],
        }),
      );

      await expect(first.writing).rejects.toThrow(/^Wrote \d+ of/);

      const left = ids((await read()).messages);
      expect(left).not.toContain(messageId(1));
      expect(left).toEqual(expect.arrayContaining(others));
      expect((await service.read(CHAT)).chat).toEqual(await onDisk());

      await send().writing;
      expect((await service.read(CHAT)).chat).toEqual(await onDisk());
      const lines = await fs.readFile(
        path.join(records.dirOf(CHAT), log),
        "utf8",
      );
      const kinds = lines.split("\n").map((line) => line.slice(0, 13));
      expect(kinds.slice(-4)).toEqual([
        '{"t":"message',
        '{"t":"part","',
        '{"t":"part","',
        "",
      ]);
    },
  );
});

describe("a write that fails", () => {
  it.each<{
    file: string;
    name: string;
    /** How often the chat is said to have changed. */
    said: number;
    show: (session: FoldedSession) => unknown;
    write: (service: ChatRecords) => Promise<void>;
  }>([
    {
      file: LOG,
      name: "a message",
      said: 2,
      show: ({ messages }) => ids(messages),
      write: (service) => sent(service, 2),
    },
    {
      file: settingsFileName(DEVICE_A),
      name: "a rename",
      said: 2,
      show: (session) => sessionOf(session).title,
      write: (service) =>
        service.setting(CHAT, SESSION, {
          field: "title",
          value: { auto: false, text: "Second" },
        }),
    },
    {
      file: LOG,
      name: "a delete",
      // Whoever deletes it says so once it is.
      said: 1,
      show: (session) => isDeleted(session),
      write: (service) => service.deleted(CHAT, SESSION),
    },
  ])(
    "leaves $name as it was, says the chat changed, and takes it again",
    async ({ file, said, show, write }) => {
      const { service } = records;
      await sent(service, 1);
      await service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: false, text: "First" },
      });
      const was = show(await read());
      const heard = heardChanges();
      failNextAppend(file);

      await expect(write(service)).rejects.toThrow("No space left");

      // As it was queued, and as it was taken back.
      expect(heard).toHaveBeenCalledTimes(said);
      expect(show(await read())).toEqual(was);
      expect((await service.read(CHAT)).chat).toEqual(await onDisk());

      await write(service);
      expect(show(await read())).not.toEqual(was);
      expect((await service.read(CHAT)).chat).toEqual(await onDisk());
    },
  );

  it("keeps what is still queued for another file", async () => {
    const { service } = records;
    const held = withResolvers<void>();
    onAppend(async ({ name }) => {
      if (name !== LOG) {
        throw new Error("No space left");
      }
      await held.promise;
    });
    const message = sent(service, 1);
    await expect(
      service.setting(CHAT, SESSION, { field: "starred", value: true }),
    ).rejects.toThrow("No space left");

    const session = await read();
    expect(ids(session.messages)).toEqual([messageId(1)]);
    expect(session.settings).toEqual({});
    held.resolve();
    await message;
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("takes back a session whose log could not be started", async () => {
    const { service } = records;
    const spy = vi
      .spyOn(fs, "open")
      .mockImplementation((file, ...rest) =>
        rest[0] === "wx"
          ? Promise.reject(new Error("No space left"))
          : open(file, ...rest),
      );
    const heard = heardChanges();
    const task = { createdAt: at(5), id: sessionId(2), parent: SESSION };
    await expect(service.startSession(CHAT, task)).rejects.toThrow(
      "No space left",
    );
    spy.mockRestore();

    expect(heard).toHaveBeenCalledTimes(2);
    expect((await service.read(CHAT)).chat.sessions).toHaveLength(1);
    await service.startSession(CHAT, task);
    await service.appendMessage(
      CHAT,
      userMessage(task.id, messageId(9), at(9)),
    );
    expect(ids((await read(task.id)).messages)).toEqual([messageId(9)]);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("takes a setting once its file opens again", async () => {
    const { service } = records;
    const star = () =>
      service.setting(CHAT, SESSION, { field: "starred", value: true });
    vi.spyOn(fs, "readFile").mockRejectedValueOnce(new Error("Not permitted"));
    await expect(star()).rejects.toThrow("Not permitted");

    await star();

    expect((await read()).settings.starred?.value).toBe(true);
  });

  it("is read all the same where its line got to its file while the chat was folded again", async () => {
    const { service } = records;
    const title = () =>
      service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: false, text: "Second" },
      });
    const append = withResolvers<void>();
    onAppend(async ({ bytes, name }) => {
      if (name !== LOG) {
        throw new Error("No space left");
      }
      await append.promise;
      await fs.appendFile(path.join(records.dirOf(CHAT), LOG), bytes);
      throw new Error("Gone");
    });
    const message = sent(service, 1);
    const files = [withResolvers<void>(), withResolvers<void>()] as const;
    await expect(title()).rejects.toThrow("No space left");
    vi.spyOn(fs, "readFile").mockImplementationOnce(async (...args) => {
      const bytes = await readFile(...args);
      files[0].resolve();
      await files[1].promise;
      return bytes;
    });

    const reading = read();
    await files[0].promise;
    append.resolve();
    await expect(message).rejects.toThrow("Gone");
    files[1].resolve();

    expect(ids((await reading).messages)).toEqual([messageId(1)]);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("is tried again by the next read when the files cannot be read", async () => {
    const { service } = records;
    await sent(service, 1);
    failNextAppend(LOG);
    await expect(sent(service, 2)).rejects.toThrow("No space left");
    vi.spyOn(fs, "readFile").mockRejectedValueOnce(new Error("Not permitted"));

    await expect(service.read(CHAT)).rejects.toThrow("Not permitted");
    expect(service.isWriting(CHAT)).toBe(true);
    expect(ids((await read()).messages)).toEqual([messageId(1)]);
    expect(service.isWriting(CHAT)).toBe(false);
  });

  it("is read by a write that comes before any read", async () => {
    const { service } = records;
    failNextAppend(LOG);
    await expect(sent(service, 1)).rejects.toThrow("No space left");

    await sent(service, 2);

    expect(ids((await read()).messages)).toEqual([messageId(2)]);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it.each(["close", "dispose", "landed"] as const)(
    "has %s wait for a write that waits on the chat being folded again",
    async (method) => {
      const { service } = records;
      failNextAppend(LOG);
      await expect(sent(service, 1)).rejects.toThrow("No space left");

      const writing = sent(service, 2);
      await service[method](CHAT);

      const [session] = (await onDisk()).sessions;
      expect(ids(session?.messages ?? [])).toEqual([messageId(2)]);
      await writing;
    },
  );

  it.each([
    { rests: 450, took: 50 },
    { rests: 1000, took: 200 },
  ])(
    "has the chat rest $rests ms after a fold of $took ms before another",
    async ({ rests, took }) => {
      const { service } = records;
      vi.useFakeTimers({ toFake: ["performance", "setTimeout"] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      vi.spyOn(fs, "readFile").mockImplementation((...args) => {
        vi.advanceTimersByTime(took);
        return readFile(...args);
      });
      const listed = vi.spyOn(fs, "readdir");
      failNextAppend(LOG);
      await expect(sent(service, 1)).rejects.toThrow("No space left");
      await service.read(CHAT);
      failNextAppend(LOG);
      await expect(sent(service, 2)).rejects.toThrow("No space left");

      listed.mockClear();
      const reading = service.read(CHAT);
      await vi.advanceTimersByTimeAsync(rests - 1);
      expect(listed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(listed).toHaveBeenCalled();
      await reading;
    },
  );
});

describe("a write whose line cannot be synced", () => {
  const synced = withTestRecords({ device: DEVICE_A, fsync: true });

  it("fails, and is read all the same, since the line is in the file", async () => {
    const { service } = synced;
    await service.startSession(CHAT, { createdAt: at(0), id: SESSION });
    vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
      const handle = await open(file, ...rest);
      if (opensToAppend(rest[0])) {
        vi.spyOn(handle, "sync").mockRejectedValue(new Error("Sync failed"));
      }
      return handle;
    });

    await expect(sent(service, 1)).rejects.toThrow("Sync failed");

    expect(service.isWriting(CHAT)).toBe(false);
    const { chat } = await service.read(CHAT);
    expect(ids(chat.sessions[0]?.messages ?? [])).toEqual([messageId(1)]);
    expect(chat).toEqual(await foldChatInFolder(synced.dirOf(CHAT)));
    vi.restoreAllMocks();
  });
});

describe("a file that is not as the chat was folded from", () => {
  it("is read by the next read, where the catch-up that found it so could not", async () => {
    const { service } = records;
    await fromElsewhere(1);
    await service.catchUp(CHAT);
    await fromElsewhere(2);
    vi.spyOn(fs, "readFile").mockRejectedValueOnce(new Error("Not permitted"));
    await expect(service.catchUp(CHAT)).rejects.toThrow("Not permitted");

    expect(ids((await read()).messages)).toEqual([messageId(2)]);
  });

  it("is read again where the chat was being folded from what it was", async () => {
    const { service } = records;
    await fromElsewhere(1);
    await service.catchUp(CHAT);
    failNextAppend(logFileName(SESSION, DEVICE_A, 2));
    await expect(sent(service, 5)).rejects.toThrow("No space left");
    const held = withResolvers<void>();
    const isRead = withResolvers<void>();
    vi.spyOn(fs, "readFile").mockImplementation(async (...args) => {
      const bytes = await readFile(...args);
      if (String(args[0]).includes(DEVICE_B)) {
        isRead.resolve();
        await held.promise;
      }
      return bytes;
    });
    const reading = read();
    await isRead.promise;
    await fromElsewhere(2);
    const compared = withResolvers<void>();
    vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
      const handle = await open(file, ...rest);
      if (String(file).includes(DEVICE_B)) {
        const close = handle.close.bind(handle);
        Object.defineProperty(handle, "close", {
          value: async () => {
            await close();
            setImmediate(compared.resolve);
          },
        });
      }
      return handle;
    });
    const caughtUp = service.catchUp(CHAT);
    await compared.promise;
    held.resolve();
    await Promise.all([caughtUp, reading]);

    expect(ids((await read()).messages)).toEqual([messageId(2)]);
  });

  it("is read again where a fold under way read it before it had all arrived", async () => {
    const { service } = records;
    await fromElsewhere(1);
    await service.catchUp(CHAT);
    failNextAppend(logFileName(SESSION, DEVICE_A, 2));
    await expect(sent(service, 5)).rejects.toThrow("No space left");
    const file = path.join(records.dirOf(CHAT), logFileName(SESSION, DEVICE_B));
    const whole = await fs.readFile(file);
    await fs.writeFile(file, whole.subarray(0, 20));
    const held = withResolvers<void>();
    const compared = [withResolvers<void>(), withResolvers<void>()];
    let opened = 0;
    vi.spyOn(fs, "open").mockImplementation(async (name, ...rest) => {
      const handle = await open(name, ...rest);
      if (String(name) === file) {
        const nth = opened++;
        const close = handle.close.bind(handle);
        Object.defineProperty(handle, "close", {
          value: async () => {
            await close();
            compared[nth]?.resolve();
            if (nth === 0) {
              await held.promise;
            }
          },
        });
      }
      return handle;
    });
    const reading = read();
    await compared[0]?.promise;
    await fs.writeFile(file, whole);
    const caughtUp = service.catchUp(CHAT);
    await compared[1]?.promise;
    held.resolve();
    await Promise.all([caughtUp, reading]);

    expect(ids((await read()).messages)).toEqual([messageId(1)]);
  });

  it("is read again where the chat was first read before it had all arrived", async () => {
    const { service } = records;
    await fromElsewhere(1);
    const file = path.join(records.dirOf(CHAT), logFileName(SESSION, DEVICE_B));
    const whole = await fs.readFile(file);
    await fs.writeFile(file, whole.subarray(0, 20));
    await service.close(CHAT);
    const isRead = withResolvers<void>();
    const held = withResolvers<void>();
    vi.spyOn(fs, "readFile").mockImplementation(async (...args) => {
      const bytes = await readFile(...args);
      if (String(args[0]) === file) {
        isRead.resolve();
        await held.promise;
      }
      return bytes;
    });
    const opening = service.open(CHAT);
    await isRead.promise;
    await fs.writeFile(file, whole);
    const caughtUp = service.catchUp(CHAT);
    held.resolve();
    const [release] = await Promise.all([opening, caughtUp]);

    expect(ids((await read()).messages)).toEqual([messageId(1)]);
    release();
  });

  const put = (device: DeviceId, lines: LogRecord[]) =>
    fs.writeFile(
      path.join(records.dirOf(CHAT), logFileName(SESSION, device)),
      lines.map(recordLine).join(""),
    );

  it("keeps a message for a log being started, where the log begins with another header while the chat is folded again", async () => {
    const { service } = records;
    await sent(service, 1);
    await fromElsewhere(2);
    await service.catchUp(CHAT);
    // One more in this device's log than it had read, which the header of
    // the log it starts after that says it carries on from.
    await fs.appendFile(
      path.join(records.dirOf(CHAT), LOG),
      recordLine(messageRecord(2, userMessage(SESSION, messageId(3), at(3)))),
    );
    failNextAppend(settingsFileName(DEVICE_A));
    const starting = withResolvers<void>();
    const { append } = RecordWriter.prototype;
    const isStarted = withResolvers<void>();
    vi.spyOn(RecordWriter.prototype, "append").mockImplementation(
      async function (this: RecordWriter, record) {
        await starting.promise;
        const seq = await append.call(this, record);
        setImmediate(isStarted.resolve);
        return seq;
      },
    );
    const sending = sent(service, 4);
    await expect(
      service.setting(CHAT, SESSION, { field: "starred", value: true }),
    ).rejects.toThrow("No space left");
    const folding = withResolvers<void>();
    const isFolding = withResolvers<void>();
    vi.spyOn(fs, "readFile").mockImplementation(async (...args) => {
      const bytes = await readFile(...args);
      if (String(args[0]).includes(DEVICE_B)) {
        isFolding.resolve();
        await folding.promise;
      }
      return bytes;
    });
    const reading = read();
    await isFolding.promise;
    starting.resolve();
    await isStarted.promise;
    folding.resolve();

    expect(ids((await reading).messages)).toContain(messageId(4));
    await sending;
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("keeps a message for a log another write was to start, where that start failed", async () => {
    const { service } = records;
    await sent(service, 1);
    await fromElsewhere(2);
    await service.catchUp(CHAT);
    const starts = [withResolvers<void>(), withResolvers<void>()];
    let started = 0;
    vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
      if (rest[0] === "wx") {
        await starts[started++]?.promise;
      }
      return open(file, ...rest);
    });
    const failing = sent(service, 3);
    // Has the log opened again before the next write to it.
    await settingFromElsewhere({ field: "starred", value: true });
    await service.catchUp(CHAT);
    const sending = sent(service, 4);
    starts[0]?.reject(new Error("No space left"));
    await expect(failing).rejects.toThrow("No space left");

    expect(ids((await read()).messages)).toEqual([1, 2, 4].map(messageId));
    starts[1]?.resolve();
    await sending;
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("has a log's own header where another write carries on in it as it is started", async () => {
    const { service } = records;
    await sent(service, 1);
    await fromElsewhere(2);
    await service.catchUp(CHAT);
    holdAppends();
    const starting = sent(service, 3);
    // Has the log opened again before the next write to it.
    await settingFromElsewhere({ field: "starred", value: true });
    await service.catchUp(CHAT);
    const sending = service.retract(
      CHAT,
      SESSION,
      [messageId(3)],
      messageId(3),
    );
    releaseAppends();
    await Promise.all([starting, sending]);

    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("has a write go after the last record of a log put back since", async () => {
    const { service } = records;
    await service.close(CHAT);
    await fs.rm(path.join(records.dirOf(CHAT), LOG));
    await put(DEVICE_B, [header(0, { device: DEVICE_B, id: SESSION })]);
    const release = await service.open(CHAT);
    await put(DEVICE_A, [
      header(0, {
        continues: { [DEVICE_B]: 0 },
        device: DEVICE_A,
        id: SESSION,
      }),
      messageRecord(1, userMessage(SESSION, messageId(1), at(1))),
      messageRecord(2, userMessage(SESSION, messageId(2), at(2))),
    ]);

    await sent(service, 3);

    const { chat } = await service.read(CHAT);
    expect(ids(chat.sessions[0]?.messages ?? [])).toEqual(
      [1, 2, 3].map(messageId),
    );
    expect(chat).toEqual(await onDisk());
    release();
  });

  it("has two writes that each open a log go after the last record put back in it since", async () => {
    const { service } = records;
    await sent(service, 1);
    await settingFromElsewhere({ field: "starred", value: true });
    await service.catchUp(CHAT);
    await fs.appendFile(
      path.join(records.dirOf(CHAT), LOG),
      recordLine(messageRecord(2, userMessage(SESSION, messageId(2), at(2)))),
    );
    const { mkdir } = fs;
    const opening = withResolvers<void>();
    vi.spyOn(fs, "mkdir").mockImplementationOnce(async (...args) => {
      await opening.promise;
      return mkdir(...args);
    });
    const first = sent(service, 3);
    // Has the log opened again before the next write to it.
    await settingFromElsewhere({ field: "starred", value: false }, at(60));
    await service.catchUp(CHAT);
    const second = sent(service, 4);
    opening.resolve();
    await Promise.all([first, second]);

    expect(ids((await read()).messages)).toEqual([1, 2, 3, 4].map(messageId));
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("has a write go after those queued for a log still being opened, once the chat is folded again", async () => {
    const { service } = records;
    await sent(service, 1);
    await settingFromElsewhere({ field: "starred", value: true });
    await service.catchUp(CHAT);
    await fs.appendFile(
      path.join(records.dirOf(CHAT), LOG),
      recordLine(messageRecord(2, userMessage(SESSION, messageId(2), at(2)))),
    );
    failNextAppend(settingsFileName(DEVICE_A));
    const { mkdir } = fs;
    const isOpening = withResolvers<void>();
    const opening = withResolvers<void>();
    vi.spyOn(fs, "mkdir").mockImplementationOnce(async (...args) => {
      isOpening.resolve();
      await opening.promise;
      return mkdir(...args);
    });
    const first = sent(service, 3);
    await isOpening.promise;
    await expect(
      service.setting(CHAT, SESSION, { field: "unread", value: null }),
    ).rejects.toThrow("No space left");
    expect(ids((await read()).messages)).toEqual([1, 2, 3].map(messageId));
    const second = sent(service, 4);
    opening.resolve();
    await Promise.all([first, second]);

    expect(ids((await read()).messages)).toEqual([1, 2, 3, 4].map(messageId));
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("reads its own log again once a folder moved aside under a write is back", async () => {
    const { service } = records;
    await service.setting(CHAT, SESSION, { field: "unread", value: null });
    await service.close(CHAT);
    await sent(service, 1);
    const dir = records.dirOf(CHAT);
    await fs.rename(dir, `${dir}.aside`);
    // Makes the folder again, and folds the chat from it with no log there.
    await service.setting(CHAT, SESSION, { field: "starred", value: true });
    expect((await service.read(CHAT)).chat.sessions).toEqual([]);
    await fs.rename(path.join(`${dir}.aside`, LOG), path.join(dir, LOG));
    await fromElsewhere(2);
    await service.catchUp(CHAT);

    expect(ids((await read()).messages)).toEqual([1, 2].map(messageId));
    await sent(service, 3);
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("goes on with its log once a write found it moved aside, and it is back", async () => {
    const { service } = records;
    await sent(service, 1);
    const dir = records.dirOf(CHAT);
    await fs.rename(dir, `${dir}.aside`);
    await fs.mkdir(dir);
    await expect(sent(service, 2)).rejects.toThrow("ENOENT");
    expect(await fs.readdir(dir)).toEqual([]);
    await fs.rename(path.join(`${dir}.aside`, LOG), path.join(dir, LOG));
    await fromElsewhere(3);
    await service.catchUp(CHAT);
    await sent(service, 4);

    expect(ids((await read()).messages)).toEqual([1, 3, 4].map(messageId));
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
  });

  it("begins another log where one was made with no header in it", async () => {
    const { service } = records;
    await sent(service, 1);
    await fromElsewhere(2);
    await service.catchUp(CHAT);
    let failed = false;
    onAppend(({ name }) => {
      if (!failed && name === logFileName(SESSION, DEVICE_A, 2)) {
        failed = true;
        throw new Error("No space left");
      }
    });
    // Listened to from the start: a slow disk can fail it before the next lines end.
    const failing = sent(service, 3);
    failing.catch(noop);
    // Has the log opened again before the next write to it.
    await settingFromElsewhere({ field: "starred", value: true });
    await service.catchUp(CHAT);
    const sending = sent(service, 4);
    await expect(failing).rejects.toThrow("No space left");
    await sending;

    const chat = await onDisk();
    expect(ids(chat.sessions[0]?.messages ?? [])).toEqual(
      [1, 2, 4].map(messageId),
    );
    expect((await service.read(CHAT)).chat).toEqual(chat);
  });

  it("places what is queued for a new log by where this device left its last one", async () => {
    const { service } = records;
    await sent(service, 1, 2, 3);
    await service.close(CHAT);
    // Put back as an older copy, with the message sent first alone in it.
    const file = path.join(records.dirOf(CHAT), LOG);
    const lines = (await fs.readFile(file, "utf8")).split("\n");
    await fs.writeFile(file, `${lines.slice(0, 2).join("\n")}\n`);
    vi.spyOn(cursors, "ownLogCursor").mockReturnValue({
      cursor: { lastSeq: 3, size: 10_000, tailHash: "" },
      name: LOG,
    });
    const visitedElsewhere = (...visited: string[]) =>
      put(DEVICE_B, [
        header(0, {
          continues: { [DEVICE_A]: 1 },
          device: DEVICE_B,
          id: SESSION,
        }),
        ...visited.map((site, index) => ({
          at: at(index),
          seq: index + 1,
          t: "sites" as const,
          visited: [site],
        })),
      ]);
    await visitedElsewhere();
    const release = await service.open(CHAT);
    holdAppends();
    const writing = service.sites(CHAT, SESSION, ["here.example"]);
    await visitedElsewhere("one.example", "two.example");
    await service.catchUp(CHAT);
    const queued = (await read()).sites;
    releaseAppends();
    await writing;

    expect(queued).toEqual(["here.example"]);
    expect((await onDisk()).sessions[0]?.sites).toEqual(queued);
    release();
  });

  it("has a setting go after the last of a settings file put back since", async () => {
    const { service } = records;
    const file = path.join(records.dirOf(CHAT), settingsFileName(DEVICE_A));
    for (const text of ["First", "Second"]) {
      await service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: false, text },
      });
    }
    const kept = await fs.readFile(file);
    await service.close(CHAT);
    await fs.rm(file);
    const release = await service.open(CHAT);
    await fs.writeFile(file, kept);

    await service.setting(CHAT, SESSION, { field: "starred", value: true });

    const session = await read();
    expect(sessionOf(session)).toMatchObject({
      starredAt: expect.any(Date),
      title: "Second",
    });
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
    release();
  });

  it("refuses a setting whose file has more in it than the chat could be folded again from", async () => {
    const { service } = records;
    const file = path.join(records.dirOf(CHAT), settingsFileName(DEVICE_A));
    const titled = (text: string) =>
      service.setting(CHAT, SESSION, {
        field: "title",
        value: { auto: false, text },
      });
    await titled("First");
    const kept = await fs.readFile(file);
    await service.close(CHAT);
    await fs.rm(file);
    const release = await service.open(CHAT);
    await fs.writeFile(file, kept);
    let reads = 0;
    vi.spyOn(fs, "readFile").mockImplementation((...args) =>
      // Read once to open it, and again to fold the chat.
      String(args[0]) === file && ++reads === 2
        ? Promise.reject(new Error("Not permitted"))
        : readFile(...args),
    );

    await expect(titled("Second")).rejects.toThrow("Not permitted");
    expect(sessionOf(await read()).title).toBe("First");

    await titled("Third");
    expect(sessionOf(await read()).title).toBe("Third");
    expect((await service.read(CHAT)).chat).toEqual(await onDisk());
    release();
  });
});
