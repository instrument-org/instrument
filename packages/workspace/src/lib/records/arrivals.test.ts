import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Arrival, RecordArrivals } from "./arrivals";
import { ChatRecords } from "./chat-records";
import { planDeliveries, simulateChat } from "./fake-sync";
import { logFileName } from "./file-names";
import { type LogRecord, recordLine } from "./record";
import { createRandom } from "./seeded-random";
import {
  assistantMessage,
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

const SESSION = sessionId(1);
const SESSION_2 = sessionId(2);

let chatsDir = "";
let reader: ChatRecords;
let arrived: Arrival[];
let gone: string[];
let arrivals: RecordArrivals;

function recordsDir(chat: string = CHAT) {
  return path.join(chatsDir, chat);
}

function lines(...records: LogRecord[]) {
  return records.map(recordLine).join("");
}

async function messageIds(records: ChatRecords, session = SESSION) {
  const read = await records.read(CHAT);
  return read.chat.sessions
    .find(({ id }) => id === session)
    ?.messages.map(({ id }) => id);
}

beforeEach(async () => {
  chatsDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "record-arrivals-")),
  );
  reader = new ChatRecords({
    app: "0.0.0-test",
    device: DEVICE_A,
    dirOf: (chatId) => recordsDir(chatId),
    fsync: false,
  });
  arrived = [];
  gone = [];
  arrivals = new RecordArrivals({
    chatsDir,
    device: DEVICE_A,
    onArrival: (arrival) => {
      arrived.push(arrival);
    },
    onGone: (chat) => {
      gone.push(chat);
    },
    watch: false,
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  arrivals.stop();
  await reader.dispose();
  await fs.rm(chatsDir, { force: true, recursive: true });
});

/** Another device's log of the chat's session, with its first message. */
async function otherDeviceStarted() {
  await fs.mkdir(recordsDir(), { recursive: true });
  await fs.writeFile(
    path.join(recordsDir(), logFileName(SESSION, DEVICE_B)),
    lines(
      header(0, { device: DEVICE_B, id: SESSION }),
      messageRecord(1, userMessage(SESSION, messageId(1), at(1))),
    ),
  );
}

describe("another device's records reaching a running app", () => {
  it("folds only what another device's log gained, and names the messages it brought", async () => {
    await otherDeviceStarted();
    await reader.read(CHAT);
    await arrivals.start();
    await fs.appendFile(
      path.join(recordsDir(), logFileName(SESSION, DEVICE_B)),
      lines(messageRecord(2, assistantMessage(SESSION, messageId(2), at(2)))),
    );
    const readFile = vi.spyOn(fs, "readFile");

    await arrivals.look();
    const held = await reader.catchUp(CHAT);

    expect(arrived).toEqual([
      {
        chat: CHAT,
        messages: [{ id: messageId(2), removed: false, sessionId: SESSION }],
        new: false,
        session: false,
      },
    ]);
    expect(held).toBe(true);
    expect(readFile).not.toHaveBeenCalled();
    expect(await messageIds(reader)).toEqual([messageId(1), messageId(2)]);
  });

  it.each([
    ["longer", assistantMessage(SESSION, messageId(3), at(3))],
    ["as long", userMessage(SESSION, messageId(3), at(3))],
  ])(
    "folds another device's log again once it is replaced by one %s, and names the message it brought",
    async (_size, theirs) => {
      await otherDeviceStarted();
      const log = path.join(recordsDir(), logFileName(SESSION, DEVICE_B));
      const start = await fs.readFile(log, "utf8");
      // An older build there wrote this in the workspace folder, in place.
      await fs.appendFile(
        log,
        lines(messageRecord(2, userMessage(SESSION, messageId(2), at(2)))),
      );
      // Both written at one time, as a coarse file clock can have it.
      const written = new Date(at(2));
      await fs.utimes(log, written, written);
      await reader.read(CHAT);
      await arrivals.start();

      // The current build there set that aside and sent its own log, which
      // the copier here takes in as it replaces a file.
      const replaced = `${log}.tmp`;
      await fs.writeFile(replaced, start + lines(messageRecord(2, theirs)));
      await fs.utimes(replaced, written, written);
      await fs.rename(replaced, log);
      await arrivals.look();
      await reader.catchUp(CHAT);

      expect(await messageIds(reader)).toEqual([messageId(1), messageId(3)]);
      expect(arrived.flatMap(({ messages }) => messages)).toContainEqual({
        id: messageId(3),
        removed: false,
        sessionId: SESSION,
      });
    },
  );

  // The chat is read again from its folder file by file, and a write can
  // land in a file already read.
  it("keeps a message written here while another device's replaced log is folded again", async () => {
    await otherDeviceStarted();
    const theirs = path.join(recordsDir(), logFileName(SESSION, DEVICE_B));
    await fs.appendFile(
      theirs,
      lines(messageRecord(2, assistantMessage(SESSION, messageId(3), at(3)))),
    );
    await reader.catchUp(CHAT);
    await reader.appendMessage(CHAT, userMessage(SESSION, messageId(2), at(2)));
    await fs.writeFile(
      theirs,
      lines(
        header(0, { device: DEVICE_B, id: SESSION }),
        messageRecord(1, userMessage(SESSION, messageId(1), at(1))),
      ),
    );
    const read = fs.readFile.bind(fs);
    let isWritten = false;
    vi.spyOn(fs, "readFile").mockImplementation(async (file, options) => {
      const bytes = await read(file, options);
      if (
        !isWritten &&
        typeof file === "string" &&
        path.basename(file) === logFileName(SESSION, DEVICE_A)
      ) {
        isWritten = true;
        await reader.appendMessage(
          CHAT,
          userMessage(SESSION, messageId(4), at(4)),
        );
      }
      return bytes;
    });

    await reader.catchUp(CHAT);

    expect(isWritten).toBe(true);
    expect(await messageIds(reader)).toEqual([
      messageId(1),
      messageId(2),
      messageId(4),
    ]);
  });

  it("folds a log of this device's that the copier took into a chat already here, and only once it says so", async () => {
    await otherDeviceStarted();
    await reader.read(CHAT);
    await arrivals.start();
    const own = logFileName(SESSION_2, DEVICE_A);
    // As a restore brings it back to the workspace folder and the copier
    // takes it into the local copy, behind this device's writes.
    await fs.writeFile(
      path.join(recordsDir(), own),
      lines(
        header(0, { device: DEVICE_A, id: SESSION_2 }),
        messageRecord(1, userMessage(SESSION_2, messageId(3), at(3))),
      ),
    );

    await arrivals.look();
    expect(arrived).toEqual([]);

    arrivals.filesArrived([`${CHAT}/${own}`, `another-chat/${own}`]);
    await arrivals.look([]);
    const held = await reader.catchUp(CHAT);

    expect(arrived).toEqual([
      {
        chat: CHAT,
        messages: [{ id: messageId(3), removed: false, sessionId: SESSION_2 }],
        new: false,
        session: true,
      },
    ]);
    expect(held).toBe(true);
    expect(await messageIds(reader, SESSION_2)).toEqual([messageId(3)]);
  });

  it("folds another device's message the copier says it took in, with no watch or window to say so", async () => {
    await otherDeviceStarted();
    await arrivals.start();
    const theirs = logFileName(SESSION, DEVICE_B);
    await fs.appendFile(
      path.join(recordsDir(), theirs),
      lines(messageRecord(2, userMessage(SESSION, messageId(2), at(2)))),
    );

    // The second chat is still on its way, with no folder here yet.
    arrivals.filesArrived([`${CHAT}/${theirs}`, `another-chat/${theirs}`]);
    await arrivals.look([]);

    expect(arrived.map(({ chat, messages }) => ({ chat, messages }))).toEqual([
      {
        chat: CHAT,
        messages: [{ id: messageId(2), removed: false, sessionId: SESSION }],
      },
    ]);
    expect(gone).toEqual([]);
  });

  it("says the session changed when another device's word that it is done comes alone", async () => {
    await otherDeviceStarted();
    await arrivals.start();
    const theirs = logFileName(SESSION, DEVICE_B);
    await fs.appendFile(
      path.join(recordsDir(), theirs),
      lines({
        ask: "ask-1",
        at: at(2),
        how: "stopped",
        seq: 2,
        t: "deviceDone",
      }),
    );

    arrivals.filesArrived([`${CHAT}/${theirs}`]);
    await arrivals.look([]);

    expect(arrived).toMatchObject([{ chat: CHAT, session: true }]);
  });

  // A file with contents and no blocks on disk is how macOS shows one kept in
  // the cloud; a sparse file looks the same to `stat`.
  it.runIf(process.platform === "darwin")(
    "passes over a log whose new bytes are only in the cloud until they come down",
    async () => {
      await otherDeviceStarted();
      await reader.read(CHAT);
      await arrivals.start();
      const log = path.join(recordsDir(), logFileName(SESSION, DEVICE_B));
      const grown = lines(
        header(0, { device: DEVICE_B, id: SESSION }),
        messageRecord(1, userMessage(SESSION, messageId(1), at(1))),
        messageRecord(2, assistantMessage(SESSION, messageId(2), at(2))),
      );
      await fs.writeFile(log, "");
      await fs.truncate(log, Buffer.byteLength(grown));
      const open = vi.spyOn(fs, "open");

      await arrivals.look();
      expect(arrived).toEqual([]);
      expect(open).not.toHaveBeenCalled();

      await fs.writeFile(log, grown);
      await arrivals.look();
      expect(arrived).toEqual([
        {
          chat: CHAT,
          messages: [{ id: messageId(2), removed: false, sessionId: SESSION }],
          new: false,
          session: false,
        },
      ]);
    },
  );

  // Each device's state is its own, read by nothing on this one.
  it("brings nothing for another device's state file", async () => {
    await otherDeviceStarted();
    await arrivals.start();
    await fs.writeFile(
      path.join(recordsDir(), `state.${DEVICE_B}.json`),
      JSON.stringify({ browserTabs: [] }),
    );

    await arrivals.look();

    expect(arrived).toEqual([]);
  });

  it("folds a log another device started in a chat already held", async () => {
    await otherDeviceStarted();
    await reader.read(CHAT);
    await arrivals.start();
    const task = sessionId(2);
    await fs.writeFile(
      path.join(recordsDir(), logFileName(task, DEVICE_B)),
      lines(
        header(0, { device: DEVICE_B, id: task, parent: SESSION }),
        messageRecord(1, userMessage(task, messageId(3), at(3))),
      ),
    );

    await arrivals.look();
    await reader.catchUp(CHAT);

    expect(arrived.map(({ messages }) => messages)).toEqual([
      [{ id: messageId(3), removed: false, sessionId: task }],
    ]);
    expect(await messageIds(reader, task)).toEqual([messageId(3)]);
  });

  it("folds a sync engine's conflict copy of a log once", async () => {
    await otherDeviceStarted();
    await reader.read(CHAT);
    await arrivals.start();
    const log = path.join(recordsDir(), logFileName(SESSION, DEVICE_B));
    await fs.copyFile(log, log.replace(/\.jsonl$/, " 2.jsonl"));

    await arrivals.look();
    await reader.catchUp(CHAT);

    expect(await messageIds(reader)).toEqual([messageId(1)]);
  });

  it("hears nothing of this device's own writes", async () => {
    await reader.startSession(CHAT, { createdAt: at(0), id: SESSION });
    await arrivals.start();

    await reader.appendMessage(CHAT, userMessage(SESSION, messageId(1), at(1)));
    await arrivals.look();

    expect(arrived).toEqual([]);
  });

  it("says a chat another device started is new, without reading it", async () => {
    await arrivals.start();
    await otherDeviceStarted();

    await arrivals.look();

    expect(arrived).toEqual([
      {
        chat: CHAT,
        messages: [],
        new: true,
        session: false,
      },
    ]);
  });

  it("starts this device's next log saying it carries on after another device's records", async () => {
    await reader.startSession(CHAT, { createdAt: at(0), id: SESSION });
    await reader.appendMessage(CHAT, userMessage(SESSION, messageId(1), at(1)));
    await fs.writeFile(
      path.join(recordsDir(), logFileName(SESSION, DEVICE_B)),
      lines(
        header(0, {
          continues: { [DEVICE_A]: 1 },
          device: DEVICE_B,
          id: SESSION,
        }),
        messageRecord(1, assistantMessage(SESSION, messageId(2), at(2))),
      ),
    );

    await reader.catchUp(CHAT);
    await reader.appendMessage(CHAT, userMessage(SESSION, messageId(3), at(3)));

    expect((await fs.readdir(recordsDir())).toSorted()).toEqual(
      [
        logFileName(SESSION, DEVICE_A),
        logFileName(SESSION, DEVICE_A, 2),
        logFileName(SESSION, DEVICE_B),
      ].toSorted(),
    );
    const fresh = new ChatRecords({
      app: "0.0.0-test",
      device: DEVICE_A,
      dirOf: (chatId) => recordsDir(chatId),
      fsync: false,
    });
    const [session] = (await fresh.read(CHAT)).chat.sessions;
    expect(session?.forked).toBe(false);
    expect(session?.messages.map(({ id }) => id)).toEqual([
      messageId(1),
      messageId(2),
      messageId(3),
    ]);
    await fresh.dispose();
  });

  // The watch is handed in and fired by hand: a real one reports late, or
  // misses a write made while it is still starting, on a loaded machine.
  it("looks at a chat when its folder changes, and not for this device's own files", async () => {
    await otherDeviceStarted();
    const watches: {
      dir: string;
      listener: (event: string, filename: null | string) => void;
      recursive: boolean;
    }[] = [];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const watching = new RecordArrivals({
      chatsDir,
      device: DEVICE_A,
      onArrival: (arrival) => {
        arrived.push(arrival);
      },
      platform: "darwin",
      settleMs: 20,
      watchFs: (dir, { recursive }, listener) => {
        watches.push({ dir, listener, recursive });
        return { close: () => undefined, on: () => undefined };
      },
    });
    await watching.start();
    const look = vi.spyOn(watching, "look");
    /** Fires the chats folder's watch for one of the chat's files, as the system names it, and waits out the look it starts. */
    async function changed(name: string) {
      for (const { listener } of watches) {
        listener("change", path.join(CHAT, name));
      }
      vi.advanceTimersByTime(20);
      await Promise.all(
        look.mock.results.flatMap((result) =>
          result.type === "return" ? [result.value] : [],
        ),
      );
    }
    try {
      expect(watches.map(({ dir, recursive }) => ({ dir, recursive }))).toEqual(
        [{ dir: chatsDir, recursive: true }],
      );

      await fs.writeFile(
        path.join(recordsDir(), logFileName(SESSION, DEVICE_A)),
        lines(header(0, { device: DEVICE_A, id: SESSION })),
      );
      await changed(logFileName(SESSION, DEVICE_A));
      expect(look).not.toHaveBeenCalled();

      await fs.appendFile(
        path.join(recordsDir(), logFileName(SESSION, DEVICE_B)),
        lines(messageRecord(2, assistantMessage(SESSION, messageId(2), at(2)))),
      );
      await changed(logFileName(SESSION, DEVICE_B));

      expect(look.mock.calls).toEqual([[[CHAT]]]);
      expect(arrived.map(({ messages }) => messages)).toEqual([
        [{ id: messageId(2), removed: false, sessionId: SESSION }],
      ]);
    } finally {
      watching.stop();
      vi.useRealTimers();
    }
  });

  // Windows' recursive watch, once its folder is deleted, names the folder
  // itself by its absolute path, without end, and never errors.
  it("closes the watch once the chats folder is gone, and says so", async () => {
    let listener: (event: string, filename: null | string) => void = () =>
      undefined;
    let closed = 0;
    const errors: unknown[] = [];
    const watching = new RecordArrivals({
      chatsDir,
      device: DEVICE_A,
      onArrival: (arrival) => {
        arrived.push(arrival);
      },
      onError: (error) => {
        errors.push(error);
      },
      platform: "win32",
      watchFs: (_dir, _options, given) => {
        listener = given;
        return {
          close: () => {
            closed += 1;
          },
          on: () => undefined,
        };
      },
    });
    await watching.start();
    try {
      listener("rename", chatsDir);
      expect(closed).toBe(0);

      await fs.rm(chatsDir, { force: true, recursive: true });
      listener("rename", chatsDir);

      expect(closed).toBe(1);
      expect(errors).toHaveLength(1);
    } finally {
      watching.stop();
    }
  });
});

describe("a chat's folder watched only while something shows it", () => {
  it("looks at the chat as its watch starts, for what arrived unwatched", async () => {
    await otherDeviceStarted();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const watched: string[] = [];
    const watching = new RecordArrivals({
      chatsDir,
      device: DEVICE_A,
      onArrival: (arrival) => {
        arrived.push(arrival);
      },
      platform: "linux",
      settleMs: 20,
      watchFs: (dir) => {
        watched.push(dir);
        return { close: () => undefined, on: () => undefined };
      },
    });
    await watching.start();
    const look = vi.spyOn(watching, "look");
    try {
      await fs.appendFile(
        path.join(recordsDir(), logFileName(SESSION, DEVICE_B)),
        lines(messageRecord(2, assistantMessage(SESSION, messageId(2), at(2)))),
      );

      const unattend = watching.attend(CHAT);
      // A chat no look has seen has no fold to catch up.
      const unattendNew = watching.attend("2026-11-26-not-made-yet");
      vi.advanceTimersByTime(20);
      await Promise.all(
        look.mock.results.flatMap((result) =>
          result.type === "return" ? [result.value] : [],
        ),
      );
      unattend();
      unattendNew();

      expect(watched).toEqual([
        chatsDir,
        recordsDir(),
        recordsDir("2026-11-26-not-made-yet"),
      ]);
      expect(look.mock.calls).toEqual([[[CHAT]]]);
      expect(arrived.map(({ messages }) => messages)).toEqual([
        [{ id: messageId(2), removed: false, sessionId: SESSION }],
      ]);
    } finally {
      watching.stop();
      vi.useRealTimers();
    }
  });
});

describe("a held chat over a fake sync engine", { timeout: 30_000 }, () => {
  it.each(Array.from({ length: 12 }, (_, index) => index + 1))(
    "comes to what a fresh fold of its folder reads, seed %i",
    async (seed) => {
      const { files } = simulateChat(createRandom(seed));
      await fs.mkdir(recordsDir(), { recursive: true });
      const release = await reader.open(CHAT);
      await arrivals.start();
      const written = new Map<string, number>();

      for (const delivery of planDeliveries(
        createRandom(seed + 30_000),
        files,
      )) {
        const name = delivery.kind === "copy" ? delivery.copy : delivery.name;
        const file = path.join(recordsDir(), name);
        if (delivery.kind === "evict") {
          await fs.rm(file, { force: true });
          written.delete(name);
        } else if (delivery.kind === "grow" || delivery.kind === "copy") {
          const bytes = (files.get(delivery.name) ?? new Uint8Array()).subarray(
            0,
            delivery.size,
          );
          if ((written.get(name) ?? -1) < bytes.length) {
            await fs.writeFile(file, bytes);
            written.set(name, bytes.length);
          }
        }
        await arrivals.look([CHAT]);
        await reader.catchUp(CHAT);
      }

      const fresh = new ChatRecords({
        app: "0.0.0-test",
        device: DEVICE_A,
        dirOf: (chatId) => recordsDir(chatId),
        fsync: false,
      });
      expect((await reader.read(CHAT)).chat).toEqual(
        (await fresh.read(CHAT)).chat,
      );
      release();
      await fresh.dispose();
    },
  );
});
