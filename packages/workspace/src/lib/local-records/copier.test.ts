import fs from "node:fs";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { DatabaseSync } from "node:sqlite";
import ms from "ms";

import { ChatIdSchema } from "../../schemas/chat-id";
import { purgeChat } from "../../test/helpers/chat-marks";
import { withTempDir } from "../../test/helpers/temp-dir";
import { openWorkspaceDb } from "../workspace-db";
import { settingsFileName } from "../records/file-names";
import { foldChatInFolder } from "../records/fold-folder";
import { recordLine } from "../records/record";
import {
  DEVICE_A,
  DEVICE_B,
  header,
  messageId,
  messageRecord,
  sessionId,
  userMessage,
} from "../records/test-records";
import { openSyncedStore } from "../synced-store/synced-store";
import { syncedLine } from "../synced-store/synced-record";
import {
  type Copier,
  type CopierOptions,
  requestDownload,
  runCopier,
} from "./copier";
import { type CopierConnection, CopierClient } from "./copier-client";
import {
  channelPair,
  type CopyStatus,
  FromCopierSchema,
  ToCopierSchema,
} from "./copier-protocol";
import { chatKinds, chatsLayout } from "./chat-files";
import { FolderHeldUpError } from "./folder-gate";
import { placeholderOf } from "../workspace-files";
import { DEVICES_KINDS, kindOfDomain } from "./device-files";
import { openCopierDatabase, rowsInMemory } from "./sent-positions";
import { RecordsCopy, rewriteOwnFile } from "./records-copy";
import { localRecordsLayout } from "./local-layout";
import { removeTrashedNote, writeTrashedNote } from "./simulation/chat-trash";

const dir = withTempDir("copier");
const CHAT = "2026-12-01-trip-plans-7k3q";
const T0 = Date.parse("2026-12-01T12:00:00.000Z");

const closing: { close(): void }[] = [];
beforeEach(() => {
  // The launch writes the workspace's record before the copier starts.
  write(dataDir("workspace.json"), "{}");
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const each of closing.splice(0)) {
    each.close();
  }
});

/** The workspace's `.instrument/` and this computer's machine folder. */
const dataDir = (...parts: string[]) =>
  path.join(dir.path, "workspace", ".instrument", ...parts);
const machineDir = () => path.join(dir.path, "machine");
const local = () => localRecordsLayout(machineDir());

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const read = (file: string) => fs.readFileSync(file, "utf8");

/** Listing any of `kept`, or a folder over one, fails as it does in the copier's process while a sync service keeps the folder by name only. */
function refuseListing(kept: ReadonlySet<string>) {
  const { readdir } = fs.promises;
  vi.spyOn(fs.promises, "readdir").mockImplementation(((
    at: string,
    options?: { recursive?: boolean },
  ) => {
    const refused = [...kept].find(
      (folder) =>
        `${at}${path.sep}`.startsWith(folder + path.sep) ||
        (options?.recursive === true && folder.startsWith(at + path.sep)),
    );
    return refused === undefined
      ? readdir(at, options as object)
      : Promise.reject(
          Object.assign(new Error("Resource deadlock avoided"), {
            code: "EDEADLK",
            path: refused.length > at.length ? refused : at,
          }),
        );
    // `as`: one function over readdir's overloads.
  }) as typeof readdir);
}

const logLine = (seq: number) =>
  recordLine(header(seq, { device: DEVICE_A, id: sessionId(1) }));

/**
 * The copier and main's client, joined in memory as a process would join
 * them, with a sync service that keeps the files in `evicted` by name only.
 * Each start of the copier is a new one over the same folders.
 */
function copierAndClient({
  foldersMayArriveUntil,
  ...options
}: CopierOptions & { foldersMayArriveUntil?: number } = {}) {
  const evicted = new Set<string>();
  const copiers: Copier[] = [];
  /** Ends the copier running now, as a process that crashed or was killed ends. */
  let crash = () => undefined as void;
  let connects = 0;
  const connect = (): CopierConnection => {
    connects += 1;
    const pair = channelPair();
    const exited = new Set<() => void>();
    const copier = runCopier(
      {
        device: DEVICE_A,
        folderDataDir: dataDir(),
        foldersMayArriveUntil,
        machineDir: machineDir(),
      },
      pair.copier,
      {
        download: (file) => {
          evicted.delete(file);
          return Promise.resolve();
        },
        isKeptByNameOnly: (file) => evicted.has(file),
        sendDelayMs: 0,
        steadyMs: 0,
        watch: false,
        ...options,
      },
    );
    copiers.push(copier);
    const end = () => {
      copier.close();
      pair.main.close();
      for (const listener of exited) {
        listener();
      }
      exited.clear();
    };
    crash = end;
    return {
      ...pair.main,
      kill: end,
      onExit: (listener) => {
        exited.add(listener);
      },
    };
  };
  const client = new CopierClient({
    connect,
    device: DEVICE_A,
    folderDataDir: dataDir(),
    machineDir: machineDir(),
    restartDelaysMs: [0],
  });
  client.start();
  closing.push({ close: () => client.stop() });
  return {
    client,
    connects: () => connects,
    copier: () => copiers.at(-1),
    crash: () => {
      crash();
    },
    evicted,
  };
}

/** Holds each copy of a file of this name open once its bytes are copied. Answers what ends each, in the order they began. */
function copiesHeldOpen(name: string): (() => void)[] {
  const ends: (() => void)[] = [];
  const { copyFile } = fs.promises;
  vi.spyOn(fs.promises, "copyFile").mockImplementation(
    async (from, to, mode) => {
      await copyFile(from, to, mode);
      if (path.basename(String(from)) === name) {
        await new Promise<void>((resolve) => ends.push(resolve));
      }
    },
  );
  return ends;
}

/** This computer's copy of the chats, giving an operation on the folder 200 ms. */
function impatientCopy(): RecordsCopy {
  const copy = new RecordsCopy({
    device: DEVICE_A,
    folderDir: dataDir("chats"),
    folderMs: 200,
    kinds: chatKinds(DEVICE_A),
    layout: chatsLayout(local()),
    localDir: local().chatsDir,
    positions: rowsInMemory(),
  });
  closing.push(copy);
  return copy;
}

/** Another computer's copy of the chats, as its copier makes it, over the same workspace folder. */
function otherComputer(device = DEVICE_B) {
  const layout = localRecordsLayout(path.join(dir.path, `machine-${device}`));
  const copy = new RecordsCopy({
    device,
    folderDir: dataDir("chats"),
    kinds: chatKinds(device),
    layout: chatsLayout({
      arrivingDir: layout.arrivingDir,
      chatsDir: layout.chatsDir,
      removingDir: layout.removingDir,
      trashedDir: layout.trashedDir,
    }),
    localDir: layout.chatsDir,
    positions: rowsInMemory(),
    removedDir: layout.removedDir,
    sendDelayMs: 0,
    steadyMs: 0,
    takenIn: rowsInMemory(),
    trashedFromFolderDir: layout.trashedFromFolderDir,
  });
  closing.push(copy);
  return {
    chatDir: path.join(layout.chatsDir, CHAT),
    copy,
    layout,
    /** Takes in what the folder has and sends what this computer wrote, as a look and a pass do. */
    settle: async () => {
      await copy.takeIn(chatKinds(device));
      await copy.settled();
    },
  };
}

describe("the copier's messages", () => {
  it("read what each side sends and nothing else", () => {
    expect(ToCopierSchema.safeParse({ t: "look" }).success).toBe(true);
    expect(
      ToCopierSchema.safeParse({ call: { op: "fetched" }, id: 1, t: "call" })
        .success,
    ).toBe(true);
    expect(
      FromCopierSchema.safeParse({ files: ["x"], t: "changed" }).success,
    ).toBe(true);
    for (const garbage of [
      undefined,
      "look",
      { t: "judged" },
      { call: { op: "rm -rf" }, id: 1, t: "call" },
      { t: "exit" },
    ]) {
      expect(ToCopierSchema.safeParse(garbage).success).toBe(false);
      expect(FromCopierSchema.safeParse(garbage).success).toBe(false);
    }
  });
});

describe("requesting a download", () => {
  it("requests a file again that came and changed again before it was seen here", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const file = path.join(dir.path, "log.jsonl");
    write(file, "one\n");
    let isHere = false;
    const request = vi.fn(() => {
      isHere = request.mock.calls.length > 1;
      return Promise.resolve();
    });
    // What the first request brings changes again between the first stat and
    // the next: written as the first is read, since the stats are real while
    // the clock is not.
    const isKept = vi.fn(() => {
      if (isKept.mock.calls.length === 1) {
        write(file, "one\ntwo\n");
      }
      return !isHere;
    });
    let isDone = false;
    const downloading = requestDownload(
      request,
      isKept,
    )(file).then(() => {
      isDone = true;
    });
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(500);
      expect(isDone).toBe(true);
    });
    await downloading;
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("the copier, through main's client", () => {
  it("sends what a store here writes, and takes in another device's", async () => {
    const { client } = copierAndClient();
    const store = await openSyncedStore({
      copy: { kind: kindOfDomain("bookmarks"), records: client },
      device: DEVICE_A,
      devicesDir: client.localDir,
      domain: "bookmarks",
      now: () => T0,
    });
    closing.push(store);
    await store.apply([{ key: "a", t: "set", value: { title: "A" } }]);
    await client.settled();
    expect(read(dataDir("devices", DEVICE_A, "bookmarks.jsonl"))).toBe(
      read(path.join(client.localDir, DEVICE_A, "bookmarks.jsonl")),
    );

    write(
      dataDir("devices", DEVICE_B, "bookmarks.jsonl"),
      syncedLine({
        at: new Date(T0),
        device: DEVICE_B,
        key: "b",
        seq: 0,
        t: "set",
        value: { title: "B" },
      }),
    );
    await store.caughtUp();
    expect(store.get("b")).toEqual({ title: "B" });
  });

  it("seeds this device's file from the folder before a store opens over it", async () => {
    const line = syncedLine({
      at: new Date(T0),
      device: DEVICE_A,
      key: "a",
      seq: 0,
      t: "set",
      value: { title: "From before" },
    });
    write(dataDir("devices", DEVICE_A, "bookmarks.jsonl"), line);
    const { client } = copierAndClient();
    await client.ownReady(`${DEVICE_A}/bookmarks.jsonl`, 5000);
    expect(read(path.join(client.localDir, DEVICE_A, "bookmarks.jsonl"))).toBe(
      line,
    );
  });

  it("tells main of each device's log it took into a chat already here", async () => {
    const theirs = `${sessionId(1)}.${DEVICE_B}.jsonl`;
    write(path.join(local().chatsDir, CHAT, theirs), logLine(0));
    write(dataDir("chats", CHAT, theirs), logLine(0) + logLine(1));
    const own = `${sessionId(2)}.${DEVICE_A}.jsonl`;
    write(dataDir("chats", CHAT, own), logLine(0));
    const { client, copier } = copierAndClient();
    const heard: string[] = [];
    client.onChatFiles((files) => {
      heard.push(...files);
    });

    await copier()?.chats.takeInGroup(CHAT);

    await vi.waitFor(() => {
      expect(heard.toSorted()).toEqual(
        [`${CHAT}/${own}`, `${CHAT}/${theirs}`].toSorted(),
      );
    });
    expect(read(path.join(local().chatsDir, CHAT, own))).toBe(logLine(0));
  });

  it("says a chat new to this computer is on its way while every file of it is still downloading", async () => {
    const log = dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`);
    write(log, logLine(0).replace(DEVICE_A, DEVICE_B));
    const { copier, evicted } = copierAndClient({
      download: () => new Promise(() => undefined),
    });
    evicted.add(log);

    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    expect((await copier()?.status())?.arriving).toEqual([CHAT]);
  });

  it.each([
    { arrived: "a chat", at: () => dataDir("chats", CHAT) },
    {
      arrived: "a message's attachments",
      at: () => dataDir("chats", CHAT, "attachments", "msg_1"),
    },
  ])(
    "takes in $arrived whose folder the service keeps by name only",
    async ({ at }) => {
      const log = `${sessionId(1)}.${DEVICE_B}.jsonl`;
      write(
        dataDir("chats", CHAT, log),
        logLine(0).replace(DEVICE_A, DEVICE_B),
      );
      const photo = path.join("attachments", "msg_1", "photo.jpg");
      write(dataDir("chats", CHAT, photo), "photo");
      const keptFolders = new Set([at()]);
      refuseListing(keptFolders);
      const { copier } = copierAndClient({
        downloadListing: (folder) => {
          keptFolders.delete(folder);
          return Promise.resolve();
        },
      });

      await copier()?.chats.takeInGroup(CHAT);

      await vi.waitFor(() => {
        expect(read(path.join(local().chatsDir, CHAT, photo))).toBe("photo");
      });
      expect(fs.existsSync(path.join(local().chatsDir, CHAT, log))).toBe(true);
    },
  );

  it("still says a chat new to this computer is on its way once a download of it has failed", async () => {
    const log = dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`);
    write(log, logLine(0).replace(DEVICE_A, DEVICE_B));
    const { copier, evicted } = copierAndClient({
      download: () => Promise.reject(new Error("The service gave up")),
    });
    evicted.add(log);

    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await copier()?.chats.fetched();

    expect((await copier()?.status())?.arriving).toEqual([CHAT]);
  });

  it("lists a chat new to this computer only once its log is here, and says so meanwhile", async () => {
    const log = dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`);
    write(log, logLine(0).replace(DEVICE_A, DEVICE_B));
    write(dataDir("chats", CHAT, "blobs", "sha256-1.png"), "picture");
    const { copier, evicted } = copierAndClient({
      // Downloads that never come, until let through.
      download: () => new Promise(() => undefined),
    });
    evicted.add(log);
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    const status = await copier()?.status();
    expect(status?.arriving).toEqual([CHAT]);
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);

    evicted.delete(log);
    await copier()?.chats.takeInGroup(CHAT);
    expect((await copier()?.status())?.arriving).toEqual([]);
    expect(
      fs.readdirSync(path.join(local().chatsDir, CHAT)).toSorted(),
    ).toEqual(["blobs", path.basename(log)]);
  });

  it("counts the chats that came while others are still on their way, and says when it last matched the folder", async () => {
    const other = "2026-12-02-garden-notes-4m8x";
    const logOf = (chat: string) =>
      dataDir("chats", chat, `${sessionId(1)}.${DEVICE_B}.jsonl`);
    for (const chat of [CHAT, other]) {
      write(logOf(chat), logLine(0).replace(DEVICE_A, DEVICE_B));
    }
    // Downloads that come only once let through.
    const letThrough = new Map<string, () => void>();
    const { client, copier, evicted } = copierAndClient({
      download: (file) =>
        new Promise((resolve) => {
          letThrough.set(file, () => {
            evicted.delete(file);
            resolve();
          });
        }),
    });
    evicted.add(logOf(CHAT));
    evicted.add(logOf(other));
    await client.lookedOnce();
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(await copier()?.status()).toMatchObject({
      arriving: [CHAT, other],
      arrivingTotal: 2,
    });
    expect((await copier()?.status())?.syncedAt).toBeUndefined();

    letThrough.get(logOf(CHAT))?.();
    await copier()?.chats.takeInGroup(CHAT);
    expect(await copier()?.status()).toMatchObject({
      arriving: [other],
      arrivingTotal: 2,
    });

    letThrough.get(logOf(other))?.();
    await copier()?.chats.takeInGroup(other);
    await copier()?.chats.fetched();
    const settled = await copier()?.status();
    expect(settled).toMatchObject({ arriving: [], arrivingTotal: 0 });
    expect(settled?.syncedAt).toBeTypeOf("number");
  });

  it("counts the chats that came between two statuses", async () => {
    const chats = [
      CHAT,
      "2026-12-02-garden-notes-4m8x",
      "2026-12-03-soup-7k2p",
    ];
    for (const chat of chats) {
      write(
        dataDir("chats", chat, `${sessionId(1)}.${DEVICE_B}.jsonl`),
        logLine(0).replace(DEVICE_A, DEVICE_B),
      );
    }
    const { client, copier } = copierAndClient();
    const statuses: CopyStatus[] = [];
    client.onStatus((status) => {
      statuses.push(status);
    });
    await client.lookedOnce();
    expect(statuses.find((status) => status.lookedOnce)).toMatchObject({
      arriving: [],
      arrivingTotal: 3,
    });
    expect((await copier()?.status())?.arrivingTotal).toBe(0);
  });

  it("lists a chat new to this computer once its log is here, while a picture of it never downloads", async () => {
    const log = dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`);
    write(log, logLine(0).replace(DEVICE_A, DEVICE_B));
    const blob = dataDir("chats", CHAT, "blobs", "sha256-1.png");
    write(blob, "picture");
    const { copier, evicted } = copierAndClient({
      download: () => new Promise(() => undefined),
    });
    evicted.add(blob);

    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    expect(fs.readdirSync(path.join(local().chatsDir, CHAT))).toEqual([
      path.basename(log),
    ]);
    expect((await copier()?.status())?.arriving).toEqual([]);
  });

  it("copies in an attachment once that takes longer than an operation on the folder may, as its chat is listed meanwhile", async () => {
    const log = `${sessionId(1)}.${DEVICE_B}.jsonl`;
    const video = path.join("attachments", "msg_1", "tour.mov");
    write(dataDir("chats", CHAT, log), logLine(0));
    write(dataDir("chats", CHAT, video), "frames");
    const ends = copiesHeldOpen("tour.mov");
    const { chatsDir, root } = local();
    const copy = impatientCopy();

    expect(await copy.takeIn(chatKinds(DEVICE_A))).toEqual({ behind: true });
    expect(read(path.join(chatsDir, CHAT, log))).toBe(logLine(0));
    ends[0]?.();
    await vi.waitFor(() => {
      expect(read(path.join(chatsDir, CHAT, video))).toBe("frames");
    });
    await copy.settled();
    expect(ends).toHaveLength(1);
    expect(
      fs
        .readdirSync(root, { recursive: true })
        .filter((name) => String(name).endsWith(".tmp")),
    ).toEqual([]);
  });

  it("leaves a chat gone that went to the Trash while an attachment of it was still copied in", async () => {
    const log = `${sessionId(1)}.${DEVICE_B}.jsonl`;
    write(dataDir("chats", CHAT, log), logLine(0));
    write(dataDir("chats", CHAT, "attachments", "m1", "tour.mov"), "frames");
    const ends = copiesHeldOpen("tour.mov");
    const { arrivingDir, chatsDir, root, trashedDir } = local();
    const copy = impatientCopy();
    expect(await copy.takeIn(chatKinds(DEVICE_A))).toEqual({ behind: true });
    expect(fs.readdirSync(chatsDir)).toEqual([CHAT]);

    write(path.join(trashedDir, CHAT), "");
    fs.rmSync(path.join(chatsDir, CHAT), { recursive: true });
    ends[0]?.();
    // The copy is flushed to disk before it is thrown away, which a busy
    // disk takes seconds over.
    await vi.waitFor(
      () => {
        expect(
          fs.readdirSync(root).filter((name) => name.endsWith(".tmp")),
        ).toEqual([]);
      },
      { timeout: 10_000 },
    );
    expect(fs.readdirSync(chatsDir)).toEqual([]);
    expect(fs.existsSync(path.join(arrivingDir, CHAT))).toBe(false);
  }, 20_000);

  it("sends and takes in a sent folder's hidden and system files, and no temporary file or AppleDouble beside its file", async () => {
    const sent = (...parts: string[]) =>
      path.join(local().chatsDir, CHAT, "attachments", "m1", "Plan", ...parts);
    write(
      path.join(local().chatsDir, CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    write(sent(".env"), "KEY=1");
    write(sent(".config", "settings.json"), "{}");
    write(sent(".DS_Store"), "finder");
    write(sent("._lone"), "a person's file");
    write(sent("photo.jpg"), "photo");
    write(sent("._photo.jpg"), "apple double");
    write(path.join(local().chatsDir, CHAT, ".DS_Store"), "finder at the top");
    write(sent(".notes.md.1a2b3c4d.tmp"), "half");
    const theirs = dataDir(
      "chats",
      CHAT,
      "attachments",
      "m2",
      "Site",
      ".gitignore",
    );
    write(theirs, "node_modules");
    write(path.join(path.dirname(theirs), ".DS_Store"), "their finder");
    const { client } = copierAndClient();
    await client.settled();

    const inFolder = (...parts: string[]) =>
      dataDir("chats", CHAT, "attachments", "m1", "Plan", ...parts);
    expect(read(inFolder(".env"))).toBe("KEY=1");
    expect(read(inFolder(".config", "settings.json"))).toBe("{}");
    expect(read(inFolder(".DS_Store"))).toBe("finder");
    expect(read(inFolder("._lone"))).toBe("a person's file");
    expect(read(inFolder("photo.jpg"))).toBe("photo");
    expect(fs.existsSync(inFolder("._photo.jpg"))).toBe(false);
    expect(fs.existsSync(dataDir("chats", CHAT, ".DS_Store"))).toBe(false);
    expect(fs.existsSync(inFolder(".notes.md.1a2b3c4d.tmp"))).toBe(false);
    expect(
      read(
        path.join(
          local().chatsDir,
          CHAT,
          "attachments",
          "m2",
          "Site",
          ".gitignore",
        ),
      ),
    ).toBe("node_modules");
    expect(
      read(
        path.join(
          local().chatsDir,
          CHAT,
          "attachments",
          "m2",
          "Site",
          ".DS_Store",
        ),
      ),
    ).toBe("their finder");
  });

  it("takes a chat trashed here out of the folder, and never takes it back in", async () => {
    write(
      dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    const { client } = copierAndClient();
    await client.settled();
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(true);

    writeTrashedNote(machineDir(), CHAT);
    const trash = path.join(dir.path, "Trash");
    fs.mkdirSync(trash);
    fs.renameSync(path.join(local().chatsDir, CHAT), path.join(trash, CHAT));
    await client.settled();
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);
    expect(fs.readdirSync(local().trashedDir)).toEqual([]);

    // Put back from the Trash: in the folder again, whole.
    removeTrashedNote(machineDir(), CHAT);
    fs.renameSync(path.join(trash, CHAT), path.join(local().chatsDir, CHAT));
    removeTrashedNote(machineDir(), CHAT);
    await client.settled();
    expect(
      read(dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`)),
    ).toBe(logLine(0));
  });

  it("takes a chat trashed here out of the folder while a look was taking a file into it", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();
    const chatHere = path.join(local().chatsDir, CHAT);

    // Another device writes in the chat, and a look takes its files in.
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", CHAT, "state.dev_BBBBBBBB.json"), "{}");
    const trash = path.join(dir.path, "Trash");
    fs.mkdirSync(trash);
    const { stat } = fs.promises;
    let trashed = false;
    vi.spyOn(fs.promises, "stat").mockImplementation((file, options) => {
      // Main's trash lands just as the copier looks at the first of them.
      if (!trashed && file === dataDir("chats", CHAT, theirs)) {
        trashed = true;
        writeTrashedNote(machineDir(), CHAT);
        fs.renameSync(chatHere, path.join(trash, CHAT));
      }
      return stat(file, options);
    });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    vi.restoreAllMocks();
    expect(trashed).toBe(true);
    await client.settled();

    expect(fs.existsSync(chatHere)).toBe(false);
    expect(fs.existsSync(path.join(local().arrivingDir, CHAT))).toBe(false);
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
    expect(fs.readdirSync(local().trashedDir)).toEqual([]);

    // Put back from the Trash: whole, with what was taken in as it went.
    removeTrashedNote(machineDir(), CHAT);
    fs.renameSync(path.join(trash, CHAT), chatHere);
    removeTrashedNote(machineDir(), CHAT);
    await client.settled();
    expect(read(path.join(chatHere, theirs))).toBe(theirLine);
    expect(read(dataDir("chats", CHAT, theirs))).toBe(theirLine);
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
  });

  it("copies a chat again once the app launches after ending before its trash moved it", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const before = copierAndClient();
    await before.client.settled();
    writeTrashedNote(machineDir(), CHAT);
    before.client.stop();

    const { client } = copierAndClient();
    fs.appendFileSync(path.join(local().chatsDir, CHAT, mine), logLine(1));
    await client.settled();

    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0) + logLine(1));
  });

  it("keeps the note of a chat on its way to the Trash as the copier restarts", async () => {
    write(
      path.join(local().chatsDir, CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    const { client, connects, crash } = copierAndClient();
    await client.settled();
    writeTrashedNote(machineDir(), CHAT);

    crash();
    await vi.waitFor(() => {
      expect(connects()).toBe(2);
    });
    await client.settled();

    expect(fs.existsSync(path.join(local().trashedDir, CHAT))).toBe(true);
  });

  it("copies a chat again an hour after a trash that never moved it", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client } = copierAndClient();
    await client.settled();
    writeTrashedNote(machineDir(), CHAT);
    await client.settled();
    const note = path.join(local().trashedDir, CHAT);
    expect(fs.existsSync(note)).toBe(true);

    const hoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(note, hoursAgo, hoursAgo);
    await client.settled();

    expect(fs.existsSync(note)).toBe(false);
    expect(read(path.join(local().chatsDir, CHAT, mine))).toBe(logLine(0));
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
  });

  it("copies a chat again once the copier starts after a put back ended before the chat left the Trash", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    // The folder made meanwhile, moved out of the way, and nothing back yet.
    write(
      path.join(local().chatsDir, `.${CHAT}.1a2b3c4d.tmp`, mine),
      logLine(0),
    );
    write(path.join(local().trashedDir, CHAT), "");
    const { client } = copierAndClient();
    await client.settled();

    expect(fs.existsSync(path.join(local().trashedDir, CHAT))).toBe(false);
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
  });

  it("puts back from the Trash the lines another device wrote that were never taken in here", async () => {
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = (seq: number) =>
      recordLine(header(seq, { device: DEVICE_B, id: sessionId(2) }));
    write(
      dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    write(dataDir("chats", CHAT, theirs), theirLine(0));
    write(dataDir("chats", CHAT, "blobs", "sha256-1.png"), "picture");
    const { client, evicted } = copierAndClient();
    await client.settled();
    // Written there after the last look, one of them kept by name only.
    fs.appendFileSync(dataDir("chats", CHAT, theirs), theirLine(1));
    write(dataDir("chats", CHAT, "blobs", "sha256-2.png"), "later");
    evicted.add(dataDir("chats", CHAT, "blobs", "sha256-2.png"));

    writeTrashedNote(machineDir(), CHAT);
    const trash = path.join(dir.path, "Trash");
    fs.mkdirSync(trash);
    fs.renameSync(path.join(local().chatsDir, CHAT), path.join(trash, CHAT));
    await client.settled();
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);

    removeTrashedNote(machineDir(), CHAT);
    fs.renameSync(path.join(trash, CHAT), path.join(local().chatsDir, CHAT));
    removeTrashedNote(machineDir(), CHAT);
    await client.settled();
    expect(read(dataDir("chats", CHAT, theirs))).toBe(
      theirLine(0) + theirLine(1),
    );
    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(
      theirLine(0) + theirLine(1),
    );
    expect(read(dataDir("chats", CHAT, "blobs", "sha256-1.png"))).toBe(
      "picture",
    );
    expect(read(dataDir("chats", CHAT, "blobs", "sha256-2.png"))).toBe("later");
  });

  /** Moves the local copy of the chat to the Trash as the app does, and answers what puts it back. */
  async function trashHere(client: CopierClient) {
    writeTrashedNote(machineDir(), CHAT);
    const trash = path.join(dir.path, "Trash");
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(path.join(local().chatsDir, CHAT), path.join(trash, CHAT));
    await client.settled();
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
    return () => {
      removeTrashedNote(machineDir(), CHAT);
      fs.renameSync(path.join(trash, CHAT), path.join(local().chatsDir, CHAT));
      removeTrashedNote(machineDir(), CHAT);
    };
  }

  it("keeps a chat trashed here out of the folder while another computer still has lines of it to send", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = (seq: number) =>
      recordLine(header(seq, { device: DEVICE_B, id: sessionId(2) }));
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    const lookHere = async () => {
      await copier()?.chats.takeIn(chatKinds(DEVICE_A));
      await client.settled();
    };
    await client.settled();
    const b = otherComputer();
    await b.settle();
    write(path.join(b.chatDir, theirs), theirLine(0));
    await b.settle();
    await lookHere();
    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(theirLine(0));

    // Written on the other computer, not sent yet, as the chat is trashed here.
    fs.appendFileSync(path.join(b.chatDir, theirs), theirLine(1));
    const putBack = await trashHere(client);
    await b.copy.sendChanged();
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
    await lookHere();
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);

    putBack();
    await client.settled();
    await b.settle();
    await lookHere();
    expect(read(path.join(local().chatsDir, CHAT, mine))).toBe(logLine(0));
    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(
      theirLine(0) + theirLine(1),
    );
    expect(read(dataDir("chats", CHAT, theirs))).toBe(
      theirLine(0) + theirLine(1),
    );
  });

  it("puts back from the Trash a sent folder's system files and links that were only in the workspace folder", async () => {
    const sent = (...parts: string[]) =>
      dataDir("chats", CHAT, "attachments", "m1", "Plan", ...parts);
    write(
      dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`),
      logLine(0),
    );
    // As an earlier build kept an upload, in the workspace folder alone.
    write(sent("photo.jpg"), "photo");
    write(sent("._photo.jpg"), "apple double");
    write(sent("._lone"), "a person's file");
    write(sent(".DS_Store"), "finder");
    fs.symlinkSync("photo.jpg", sent("link"));
    write(dataDir("chats", CHAT, ".DS_Store"), "finder at the top");
    const { client } = copierAndClient();
    await client.settled();

    const putBack = await trashHere(client);
    putBack();
    await client.settled();

    const here = (...parts: string[]) =>
      path.join(local().chatsDir, CHAT, "attachments", "m1", "Plan", ...parts);
    expect(read(here("photo.jpg"))).toBe("photo");
    expect(read(here("._photo.jpg"))).toBe("apple double");
    expect(read(here("._lone"))).toBe("a person's file");
    expect(read(here(".DS_Store"))).toBe("finder");
    expect(fs.readlinkSync(here("link"))).toBe("photo.jpg");
    expect(read(path.join(local().chatsDir, CHAT, ".DS_Store"))).toBe(
      "finder at the top",
    );
  });

  it("merges a folder a put back cut short moved aside into the chat once the copier starts", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    // The app ended once the chat was back from the Trash, before it merged
    // in the folder of it made meanwhile.
    const aside = path.join(local().chatsDir, `.${CHAT}.1a2b3c4d.tmp`);
    write(path.join(aside, theirs), theirLine);
    write(path.join(local().trashedDir, CHAT), "");
    const { client } = copierAndClient();
    await client.settled();

    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(theirLine);
    expect(fs.existsSync(aside)).toBe(false);
    expect(fs.existsSync(path.join(local().trashedDir, CHAT))).toBe(false);
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
  });

  it("puts back from the Trash a newer state of this device's that another build wrote to the folder, evicted", async () => {
    const state = `state.${DEVICE_A}.json`;
    write(
      path.join(local().chatsDir, CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    write(path.join(local().chatsDir, CHAT, state), '{"revision":1}');
    const { client, copier, evicted } = copierAndClient();
    await client.settled();
    expect(read(dataDir("chats", CHAT, state))).toBe('{"revision":1}');
    // Written there by an older build on this computer after the last look.
    write(dataDir("chats", CHAT, state), '{"revision":22}');
    evicted.add(dataDir("chats", CHAT, state));

    const putBack = await trashHere(client);
    // A second removal that read the chat's note before the first took it
    // away, as the Trash's message and a look each remove.
    expect(await copier()?.chats.removeGroup(CHAT)).toBe(true);
    putBack();
    await client.settled();

    expect(read(path.join(local().chatsDir, CHAT, state))).toBe(
      '{"revision":22}',
    );
    expect(read(dataDir("chats", CHAT, state))).toBe('{"revision":22}');
  });

  it("keeps the lines another build added to this device's log in the folder once the chat is put back", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client } = copierAndClient();
    await client.settled();
    fs.appendFileSync(dataDir("chats", CHAT, mine), logLine(1));

    const putBack = await trashHere(client);
    putBack();
    await client.settled();

    const here = fs
      .readdirSync(path.join(local().chatsDir, CHAT))
      .map((name) => read(path.join(local().chatsDir, CHAT, name)));
    expect(here.some((text) => text.includes(logLine(1)))).toBe(true);
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
  });

  it("sends another device's chat back to the folder once it is put back while the copier restarts", async () => {
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", CHAT, theirs), theirLine);
    const { client, connects, crash } = copierAndClient();
    await client.settled();
    const putBack = await trashHere(client);

    crash();
    // Told while no copier runs, so never heard.
    putBack();
    await vi.waitFor(() => {
      expect(connects()).toBe(2);
    });
    await client.settled();

    expect(read(dataDir("chats", CHAT, theirs))).toBe(theirLine);
    expect(fs.readdirSync(local().trashedFromFolderDir)).toEqual([]);
  });

  it("carries on a put back cut short once its first file reached the folder", async () => {
    const theirs = (session: number) =>
      `${sessionId(session)}.${DEVICE_B}.jsonl`;
    const theirLine = (session: number) =>
      recordLine(header(0, { device: DEVICE_B, id: sessionId(session) }));
    write(dataDir("chats", CHAT, theirs(2)), theirLine(2));
    write(dataDir("chats", CHAT, theirs(3)), theirLine(3));
    const { client, connects, copier, crash } = copierAndClient();
    await client.settled();
    const putBack = await trashHere(client);

    // The folder takes one file of the chat, then is held up.
    const { rename } = fs.promises;
    let reached = 0;
    vi.spyOn(fs.promises, "rename").mockImplementation((from, to) => {
      if (String(to).startsWith(dataDir("chats", CHAT))) {
        reached += 1;
        if (reached > 1) {
          return Promise.reject(new Error("The folder is held up"));
        }
      }
      return rename(from, to);
    });
    crash();
    putBack();
    await vi.waitFor(() => {
      expect(connects()).toBe(2);
    });
    expect(
      await copier()
        ?.chats.putBackGroup(CHAT)
        .catch(() => false),
    ).toBe(false);
    vi.restoreAllMocks();
    expect(fs.readdirSync(dataDir("chats", CHAT))).toHaveLength(1);

    crash();
    await vi.waitFor(() => {
      expect(connects()).toBe(3);
    });
    await client.settled();
    expect(read(dataDir("chats", CHAT, theirs(2)))).toBe(theirLine(2));
    expect(read(dataDir("chats", CHAT, theirs(3)))).toBe(theirLine(3));
    expect(fs.readdirSync(local().trashedFromFolderDir)).toEqual([]);
  });

  it("settles all a build that deleted by the Trash left, and changes nothing at the next start", async () => {
    const named = (what: string) => `2026-12-01-${what}-7k3q`;
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    const here = (chat: string, name: string) =>
      path.join(local().chatsDir, chat, name);
    const kept = (chat: string, name: string) =>
      path.join(local().trashedFromFolderDir, chat, name);

    // In the Trash, and still to be taken out of the folder.
    write(dataDir("chats", named("in-trash"), theirs), theirLine);
    writeTrashedNote(machineDir(), named("in-trash"));
    // On its way to the Trash as the app ended.
    write(here(named("stayed"), mine), logLine(0));
    writeTrashedNote(machineDir(), named("stayed"));
    // Back from the Trash, with what only the folder had still kept.
    write(here(named("back"), mine), logLine(0));
    write(kept(named("back"), theirs), theirLine);
    // In the Trash, out of the folder.
    write(kept(named("out"), theirs), theirLine);
    // Taken out by another computer.
    write(path.join(local().removedDir, named("removed"), theirs), theirLine);
    // Put back over a folder made meanwhile, as the app ended.
    write(here(named("aside"), mine), logLine(0));
    write(here(`.${named("aside")}.0a1b2c3d.tmp`, theirs), theirLine);

    const filesNow = () =>
      [local().root, dataDir("chats")].flatMap((root) =>
        fs
          .readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => {
            const file = path.join(entry.parentPath, entry.name);
            return `${path.relative(dir.path, file)}: ${read(file)}`;
          })
          .toSorted(),
      );
    const first = copierAndClient();
    await first.client.settled();
    const settled = filesNow();

    expect(fs.existsSync(dataDir("chats", named("in-trash")))).toBe(false);
    expect(read(kept(named("in-trash"), theirs))).toBe(theirLine);
    expect(fs.readdirSync(local().trashedDir)).toEqual([]);
    expect(read(dataDir("chats", named("stayed"), mine))).toBe(logLine(0));
    for (const chat of [named("back"), named("aside")]) {
      expect(read(here(chat, theirs))).toBe(theirLine);
      expect(read(dataDir("chats", chat, mine))).toBe(logLine(0));
    }
    expect(read(dataDir("chats", named("back"), theirs))).toBe(theirLine);
    expect(read(kept(named("out"), theirs))).toBe(theirLine);
    expect(read(path.join(local().removedDir, named("removed"), theirs))).toBe(
      theirLine,
    );
    expect(fs.readdirSync(local().chatsDir).toSorted()).toEqual(
      [named("aside"), named("back"), named("stayed")].toSorted(),
    );

    first.client.stop();
    await copierAndClient().client.settled();
    expect(filesNow()).toEqual(settled);
  });

  it("forgets what it kept of a chat trashed here once it has been in the Trash a month", async () => {
    const kept = (chat: string) =>
      path.join(local().trashedFromFolderDir, chat);
    write(path.join(kept(CHAT), `${sessionId(2)}.${DEVICE_B}.jsonl`), "{}\n");
    const recent = "2026-12-01-another-chat-2abc";
    write(path.join(kept(recent), `${sessionId(2)}.${DEVICE_B}.jsonl`), "{}\n");
    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    fs.utimesSync(kept(CHAT), longAgo, longAgo);

    const { client } = copierAndClient();
    await client.settled();

    expect(fs.readdirSync(local().trashedFromFolderDir)).toEqual([recent]);
  });

  it.skipIf(process.platform === "win32")(
    "lists a chat whose removal from the folder keeps failing as one that couldn't sync",
    async () => {
      write(
        dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
        logLine(0),
      );
      const { client, copier } = copierAndClient();
      await client.settled();
      writeTrashedNote(machineDir(), CHAT);
      fs.rmSync(path.join(local().chatsDir, CHAT), { recursive: true });
      // The folder refuses the removal.
      fs.chmodSync(dataDir("chats"), 0o555);
      try {
        await client.settled();
        expect(
          (await copier()?.status())?.failed.map((each) => each.chat),
        ).toEqual([CHAT]);
      } finally {
        fs.chmodSync(dataDir("chats"), 0o755);
      }

      await client.settled();
      expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
      expect((await copier()?.status())?.failed).toEqual([]);
    },
  );

  it("leaves a chat in the folder whose local copy would not go to the Trash", async () => {
    write(
      dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    const { client } = copierAndClient();
    await client.settled();

    writeTrashedNote(machineDir(), CHAT);
    await client.settled();
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(true);
  });

  it("takes out of the local copy a chat another device trashed", async () => {
    write(
      dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`),
      logLine(0),
    );
    write(
      dataDir(
        "chats",
        "2026-12-01-another-chat-2abc",
        `${sessionId(2)}.${DEVICE_B}.jsonl`,
      ),
      logLine(0),
    );
    const { client, copier } = copierAndClient();
    await client.settled();
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(true);

    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);
    expect(
      fs.existsSync(
        path.join(local().chatsDir, "2026-12-01-another-chat-2abc"),
      ),
    ).toBe(true);
  });

  it("takes out of the local copy the last chat another device trashed, at a look and at a watch", async () => {
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    const other = "2026-12-01-another-chat-2abc";
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", other, theirs), theirLine);
    const { client, copier } = copierAndClient();
    await client.settled();

    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeInGroup(CHAT);
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);
    expect(read(path.join(local().removedDir, CHAT, theirs))).toBe(theirLine);

    fs.rmSync(dataDir("chats", other), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(fs.existsSync(path.join(local().chatsDir, other))).toBe(false);
  });

  it("keeps every chat while the workspace folder's chats folder is missing, and once it is back", async () => {
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", CHAT, theirs), theirLine);
    const { client, copier } = copierAndClient();
    await client.settled();

    fs.rmSync(dataDir("chats"), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await copier()?.chats.takeInGroup(CHAT);
    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(theirLine);

    write(dataDir("chats", CHAT, theirs), theirLine);
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(theirLine);
  });

  it("sends a chat whole again where another device took it out of the folder before a message written here was sent", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    const reply = recordLine(
      messageRecord(
        1,
        userMessage(sessionId(1), messageId(1), new Date(T0 + 1000)),
      ),
    );
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", "2026-12-01-another-chat-2abc", theirs), theirLine);
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();

    fs.appendFileSync(path.join(local().chatsDir, CHAT, mine), reply);
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(read(path.join(local().chatsDir, CHAT, mine))).toBe(
      logLine(0) + reply,
    );
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0) + reply);
    expect(read(dataDir("chats", CHAT, theirs))).toBe(theirLine);
  });

  it("follows another device's trash of a chat whose only unsent message is one its task was given", async () => {
    const task = `${sessionId(3)}.${DEVICE_A}.jsonl`;
    const begun = recordLine(
      header(0, {
        device: DEVICE_A,
        id: sessionId(3),
        parent: sessionId(1),
      }),
    );
    write(dataDir("chats", "2026-12-01-another-chat-2abc", task), begun);
    write(
      path.join(local().chatsDir, CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    write(path.join(local().chatsDir, CHAT, task), begun);
    const { client, copier } = copierAndClient();
    await client.settled();

    fs.appendFileSync(
      path.join(local().chatsDir, CHAT, task),
      recordLine(
        messageRecord(
          1,
          userMessage(sessionId(3), messageId(1), new Date(T0 + 1000)),
        ),
      ),
    );
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
  });

  it("keeps the lines this device had not sent of a chat another device trashed, and sends them once it is put back", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", "2026-12-01-another-chat-2abc", theirs), theirLine);
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));

    // Written here, not sent yet, as the other device trashes the chat.
    fs.appendFileSync(path.join(local().chatsDir, CHAT, mine), logLine(1));
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);

    // Put back there: the folder has the chat again as that device kept it.
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", CHAT, mine), logLine(0));
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(read(path.join(local().chatsDir, CHAT, mine))).toBe(
      logLine(0) + logLine(1),
    );
    expect(read(path.join(local().chatsDir, CHAT, theirs))).toBe(theirLine);
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0) + logLine(1));
  });

  it("keeps the lines this device had not sent of a chat that leaves the folder again before it has all come back", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = (seq: number) =>
      recordLine(header(seq, { device: DEVICE_B, id: sessionId(2) }));
    write(dataDir("chats", CHAT, theirs), theirLine(0));
    write(
      dataDir("chats", "2026-12-01-another-chat-2abc", theirs),
      theirLine(0),
    );
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier, evicted } = copierAndClient({
      download: () => Promise.resolve(),
    });
    await client.settled();

    // Written here, not sent yet, as the other device trashes the chat.
    fs.appendFileSync(path.join(local().chatsDir, CHAT, mine), logLine(1));
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    // Back in the folder with their log still to download, and gone again.
    const theirLog = dataDir("chats", CHAT, theirs);
    write(theirLog, theirLine(0) + theirLine(1));
    evicted.add(theirLog);
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    evicted.delete(theirLog);
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    // Put back there: the folder has the chat again as that device kept it.
    write(theirLog, theirLine(0) + theirLine(1));
    write(dataDir("chats", CHAT, mine), logLine(0));
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(read(path.join(local().chatsDir, CHAT, mine))).toBe(
      logLine(0) + logLine(1),
    );
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0) + logLine(1));
  });

  it("keeps a line written here as another device's trash takes the chat out, and sends it once the chat is put back", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", "2026-12-01-another-chat-2abc", theirs), theirLine);
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();

    // Main appends just as the copier takes the chat's local copy out.
    const chatHere = path.join(local().chatsDir, CHAT);
    const { rename, rm } = fs.promises;
    const appendFirst = (target: fs.PathLike) => {
      if (target === chatHere) {
        fs.appendFileSync(path.join(chatHere, mine), logLine(1));
      }
    };
    vi.spyOn(fs.promises, "rename").mockImplementation((from, to) => {
      appendFirst(from);
      return rename(from, to);
    });
    vi.spyOn(fs.promises, "rm").mockImplementation((target, options) => {
      appendFirst(target);
      return rm(target, options);
    });
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    vi.restoreAllMocks();
    expect(fs.existsSync(chatHere)).toBe(false);

    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", CHAT, mine), logLine(0));
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(read(path.join(chatHere, mine))).toBe(logLine(0) + logLine(1));
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0) + logLine(1));
  });

  it("merges a write that made a chat another device trashed again into what moved, and never sends it", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", "2026-12-01-another-chat-2abc", theirs), theirLine);
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    // A writer that had not heard yet appends its next line, making the
    // chat's folder again.
    write(path.join(local().chatsDir, CHAT, mine), logLine(1));
    await copier()?.chats.sendGroup(CHAT);
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
    expect(fs.existsSync(path.join(local().chatsDir, CHAT))).toBe(false);
    expect(read(path.join(local().removedDir, CHAT, mine))).toBe(
      logLine(0) + logLine(1),
    );
  });

  it("reads what was set before another device's trash and since once the chat is put back", async () => {
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", "2026-12-01-another-chat-2abc", theirs), theirLine);
    const chatHere = path.join(local().chatsDir, CHAT);
    const mine = path.join(chatHere, `${sessionId(1)}.${DEVICE_A}.jsonl`);
    const settings = path.join(chatHere, settingsFileName(DEVICE_A));
    const setting = {
      device: DEVICE_A,
      session: sessionId(1),
      t: "set",
    } as const;
    write(mine, logLine(0));
    write(
      settings,
      recordLine({
        ...setting,
        at: new Date(T0),
        field: "title",
        seq: 0,
        value: { auto: false, text: "Which dishwasher" },
      }),
    );
    const { client, copier } = copierAndClient();
    await client.settled();
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    // Starred here with no file of its settings there to go on from.
    write(
      settings,
      recordLine({
        ...setting,
        at: new Date(T0 + 1000),
        field: "starred",
        seq: 0,
        value: true,
      }),
    );
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    write(
      dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_A}.jsonl`),
      logLine(0),
    );
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    for (const folder of [chatHere, dataDir("chats", CHAT)]) {
      const [chat] = (await foldChatInFolder(folder)).sessions;
      expect({
        starred: chat?.settings.starred?.value,
        title: chat?.settings.title?.value.text,
      }).toEqual({ starred: true, title: "Which dishwasher" });
    }
  });

  it("keeps a line main appends as a chat made again after another device's trash merges into what moved", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    const theirLine = recordLine(
      header(0, { device: DEVICE_B, id: sessionId(2) }),
    );
    write(dataDir("chats", "2026-12-01-another-chat-2abc", theirs), theirLine);
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));

    // A writer that had not heard makes the chat's folder again...
    const chatHere = path.join(local().chatsDir, CHAT);
    write(path.join(chatHere, mine), logLine(1));
    // ...and appends again by path just before the merge removes what it
    // merged from.
    const { rm } = fs.promises;
    let appended = false;
    vi.spyOn(fs.promises, "rm").mockImplementation((target, options) => {
      if (!appended && options?.recursive === true) {
        appended = true;
        fs.mkdirSync(chatHere, { recursive: true });
        fs.appendFileSync(path.join(chatHere, mine), logLine(2));
      }
      return rm(target, options);
    });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    vi.restoreAllMocks();
    expect(appended).toBe(true);
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(read(path.join(local().removedDir, CHAT, mine))).toBe(
      logLine(0) + logLine(1) + logLine(2),
    );
    expect(fs.existsSync(chatHere)).toBe(false);
  });

  it("tells of this device's log as the chat it moved aside is back", async () => {
    const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
    write(
      dataDir("chats", "2026-12-01-another-chat-2abc", theirs),
      recordLine(header(0, { device: DEVICE_B, id: sessionId(2) })),
    );
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient();
    await client.settled();
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    expect(read(path.join(local().removedDir, CHAT, mine))).toBe(logLine(0));

    const told: string[] = [];
    client.onChatFiles((files) => {
      told.push(...files);
    });
    write(dataDir("chats", CHAT, mine), logLine(0));
    await copier()?.chats.takeIn(chatKinds(DEVICE_A));
    await client.settled();

    expect(read(path.join(local().chatsDir, CHAT, mine))).toBe(logLine(0));
    expect(told).toContain(`${CHAT}/${mine}`);
  });

  it("keeps a new chat it looked at before its log had a line", async () => {
    const log = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    const here = path.join(local().chatsDir, CHAT, log);
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    write(here, "");
    const { client } = copierAndClient();
    await client.settled();

    write(here, logLine(0));
    await client.settled();

    expect(read(here)).toBe(logLine(0));
    expect(read(dataDir("chats", CHAT, log))).toBe(logLine(0));
  });

  it("sends at a quit what this device wrote a moment before", async () => {
    const log = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    write(path.join(local().chatsDir, CHAT, log), logLine(0));
    const { client } = copierAndClient();
    await client.settled();
    // Written as the quit begins, before any watch could say so.
    fs.appendFileSync(path.join(local().chatsDir, CHAT, log), logLine(1));

    await client.flushThenStop(1000);

    expect(read(dataDir("chats", CHAT, log))).toBe(logLine(0) + logLine(1));
  });

  it("sends a file of this device's that main wrote plainly, with nothing said", async () => {
    // The system's file watch can miss a write made as it starts, which
    // the copier's pass over the local copy covers, so either sends it.
    const { client } = copierAndClient({ passEveryMs: 250, watch: true });
    await client.lookedOnce();

    const own = path.join(client.localDir, DEVICE_A, "tab-groups.json");
    write(own, '{"groups":[]}\n');

    await vi.waitFor(
      () => {
        expect(
          fs.existsSync(dataDir("devices", DEVICE_A, "tab-groups.json")),
        ).toBe(true);
      },
      { timeout: 5000 },
    );
    expect(read(dataDir("devices", DEVICE_A, "tab-groups.json"))).toBe(
      read(own),
    );
  });

  it("keeps lines cleared while an earlier clear was being sent out of both copies", async () => {
    const file = path.join(DEVICE_A, "activity", "2026-12.jsonl");
    const own = path.join(local().devicesDir, file);
    write(own, "one\ntwo\n");
    const { client } = copierAndClient();
    await client.settled();
    expect(read(dataDir("devices", file))).toBe("one\ntwo\n");

    rewriteOwnFile(own, "one\n");
    // The rest is cleared as the copier puts the first clear in place.
    const { rename } = fs.promises;
    vi.spyOn(fs.promises, "rename").mockImplementationOnce(async (from, to) => {
      await rename(from, to);
      rewriteOwnFile(own, undefined);
    });
    await client.settled();
    vi.restoreAllMocks();
    client.look();
    await client.settled();

    expect(fs.existsSync(own)).toBe(false);
    expect(fs.existsSync(dataDir("devices", file))).toBe(false);
  });

  it("never brings back the lines a rewrite here took out of this device's file", async () => {
    const { client } = copierAndClient();
    const own = path.join(
      client.localDir,
      DEVICE_A,
      "activity",
      "2026-12.jsonl",
    );
    write(own, "kept\ngone\n");
    await client.settled();
    expect(
      read(dataDir("devices", DEVICE_A, "activity", "2026-12.jsonl")),
    ).toBe("kept\ngone\n");

    rewriteOwnFile(own, "kept\n");
    await client.settled();
    client.look();
    await client.settled();

    expect(read(own)).toBe("kept\n");
    expect(
      read(dataDir("devices", DEVICE_A, "activity", "2026-12.jsonl")),
    ).toBe("kept\n");
  });

  it("sends and takes in nothing until its rows can be read", async () => {
    const file = path.join(machineDir(), "workspace.db");
    openWorkspaceDb(file).database.close();
    // Another process holds the database as the copier starts.
    const holder = new DatabaseSync(file);
    holder.exec("BEGIN EXCLUSIVE");
    const log = `${sessionId(1)}.${DEVICE_A}.jsonl`;
    write(path.join(local().chatsDir, CHAT, log), logLine(0));
    const { client } = copierAndClient({
      database: () => openWorkspaceDb(file).database,
      databaseRetryMs: [100],
    });

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fs.existsSync(dataDir("chats", CHAT, log))).toBe(false);

    holder.exec("COMMIT");
    holder.close();
    await client.settled();
    expect(read(dataDir("chats", CHAT, log))).toBe(logLine(0));
  });

  it("seeds a store's file and answers its looks as behind while workspace.db will not open", async () => {
    const line = syncedLine({
      at: new Date(T0),
      device: DEVICE_A,
      key: "a",
      seq: 0,
      t: "set",
      value: { title: "From before" },
    });
    write(dataDir("devices", DEVICE_A, "bookmarks.jsonl"), line);
    const { client } = copierAndClient({
      database: () => {
        throw new Error("unable to open database file");
      },
      databaseRetryMs: [60_000],
    });

    await client.ownReady(`${DEVICE_A}/bookmarks.jsonl`, 500);
    expect(read(path.join(client.localDir, DEVICE_A, "bookmarks.jsonl"))).toBe(
      line,
    );
    expect(await client.takeIn([kindOfDomain("bookmarks")])).toEqual({
      behind: true,
    });
    await client.fetched();
  });

  it("reads a look the copier never answers as behind, once its time is up", async () => {
    const pair = channelPair();
    const client = new CopierClient({
      callWaitMs: 50,
      connect: () => ({
        ...pair.main,
        kill: () => undefined,
        onExit: () => undefined,
      }),
      device: DEVICE_A,
      folderDataDir: dataDir(),
      machineDir: machineDir(),
    });
    client.start();
    closing.push({ close: () => client.stop() });

    expect(await client.takeIn([kindOfDomain("bookmarks")])).toEqual({
      behind: true,
    });
    await client.fetched();
  });

  it("says once that the copier keeps ending", async () => {
    let starts = 0;
    const onKeepsEnding = vi.fn();
    const client = new CopierClient({
      connect: () => {
        starts += 1;
        throw new Error("It would not start");
      },
      device: DEVICE_A,
      folderDataDir: dataDir(),
      machineDir: machineDir(),
      onKeepsEnding,
      restartDelaysMs: [0],
    });
    client.start();
    closing.push({ close: () => client.stop() });

    await expect.poll(() => starts).toBeGreaterThan(8);
    expect(onKeepsEnding).toHaveBeenCalledOnce();
    expect(onKeepsEnding.mock.calls[0]?.[0]).toMatchObject({
      cause: { message: "It would not start" },
    });
  });

  it("says it runs well only once a copier has run a while", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const onRunsWell = vi.fn();
      let exit: () => void = () => undefined;
      const client = new CopierClient({
        connect: () => ({
          ...channelPair().main,
          kill: () => undefined,
          onExit: (listener) => {
            exit = listener;
          },
        }),
        device: DEVICE_A,
        folderDataDir: dataDir(),
        machineDir: machineDir(),
        onRunsWell,
        restartDelaysMs: [0],
      });
      client.start();
      closing.push({ close: () => client.stop() });
      vi.advanceTimersByTime(ms("1 minute"));
      exit();
      vi.advanceTimersByTime(ms("90 seconds"));
      expect(onRunsWell).not.toHaveBeenCalled();

      vi.advanceTimersByTime(ms("1 minute"));
      expect(onRunsWell).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes a copy from the folder that an earlier copier was killed in the middle of", () => {
    const { root } = local();
    write(path.join(root, ".chats.0a1b2c3d.tmp"), "half a video");
    copierAndClient();
    expect(
      fs.readdirSync(root).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  // Main moves an unreadable workspace.db aside and makes it again; the
  // copier doing so too could move aside the file main just made.
  it("leaves an unreadable workspace.db where it is for main to move aside", () => {
    const file = path.join(machineDir(), "workspace.db");
    write(file, "not a database, and long enough to be read as one's header");

    expect(() => openCopierDatabase(file)).toThrow();
    expect(fs.readdirSync(machineDir())).toEqual(["workspace.db"]);
  });

  it("starts the copier again when it ends, failing what was asked of the one that ended", async () => {
    const { client, connects, crash, evicted } = copierAndClient({
      // A download that never comes, so the call waits on the copier.
      download: () => new Promise(() => undefined),
    });
    const apps = dataDir("devices", DEVICE_A, "apps.jsonl");
    write(apps, "{}\n");
    evicted.add(apps);
    const asked = client.ownReady(`${DEVICE_A}/apps.jsonl`, 60_000).then(
      () => "ready",
      (error: unknown) => (error instanceof Error ? error.message : "failed"),
    );
    crash();
    expect(await asked).toMatch(/could not be read/);
    await expect.poll(connects).toBe(2);
    expect(await client.takeIn([])).toEqual({ behind: false });
  });
});

/** What the service does to the workspace folder, and what of it is a delete. */
describe("a workspace whose chats and devices may still be arriving", () => {
  const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
  const inFolder = () => fs.readdirSync(dataDir()).toSorted();
  const ownFile = path.join(DEVICE_A, "device.json");

  it("makes neither folder, and sends to each once it is here", async () => {
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    write(path.join(local().devicesDir, ownFile), "{}");
    const { client, copier } = copierAndClient({
      foldersMayArriveUntil: Date.now() + ms("1 day"),
      watch: true,
    });
    await client.settled();
    expect(inFolder()).toEqual(["workspace.json"]);
    expect(await copier()?.status()).toMatchObject({ toSend: 2 });

    fs.mkdirSync(dataDir("devices", DEVICE_B), { recursive: true });
    await client.settled();
    expect(read(dataDir("devices", ownFile))).toBe("{}");
    expect(inFolder()).toEqual(["devices", "workspace.json"]);
    // Not in step while its chats may still come.
    expect((await copier()?.status())?.syncedAt).toBeUndefined();

    fs.mkdirSync(dataDir("chats"));
    await client.settled();
    expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
  });

  it("makes both once the wait has lasted its time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    write(path.join(local().chatsDir, CHAT, mine), logLine(0));
    const { client, copier } = copierAndClient({
      foldersMayArriveUntil: Date.now() + ms("1 day"),
      lookEveryMs: 5,
    });
    await client.settled();
    expect(inFolder()).toEqual(["workspace.json"]);

    vi.setSystemTime(Date.now() + ms("1 day"));
    await vi.waitFor(async () => {
      await copier()?.chats.sendGroup(CHAT);
      expect(read(dataDir("chats", CHAT, mine))).toBe(logLine(0));
    });
  });
});

describe("a workspace folder that goes missing or is emptied", () => {
  const theirs = `${sessionId(2)}.${DEVICE_B}.jsonl`;
  const mine = `${sessionId(1)}.${DEVICE_A}.jsonl`;
  const theirLine = recordLine(
    header(0, { device: DEVICE_B, id: sessionId(2) }),
  );
  const chatNamed = (n: number) => `2026-12-01-chat-${n}-7k3${n}`;
  const chatsNamed = (count: number) =>
    Array.from({ length: count }, (_, n) => chatNamed(n));
  const localLog = (chat: string) => path.join(local().chatsDir, chat, mine);
  const listed = () => fs.readdirSync(local().chatsDir).toSorted();
  const workspace = () => path.dirname(dataDir());
  const away = () => path.join(dir.path, "elsewhere");

  /** The copier with `count` chats in step, each with a log of each computer's, its rows in workspace.db. */
  async function inStep(count: number, options: CopierOptions = {}) {
    for (const chat of chatsNamed(count)) {
      write(dataDir("chats", chat, theirs), theirLine);
      write(localLog(chat), logLine(0));
    }
    const start = () => {
      const started = copierAndClient({
        database: () =>
          openWorkspaceDb(path.join(machineDir(), "workspace.db")).database,
        ...options,
      });
      const look = () => started.copier()?.chats.takeIn(chatKinds(DEVICE_A));
      return { ...started, look };
    };
    const started = start();
    await started.client.settled();
    expect(listed()).toEqual(chatsNamed(count));
    return { ...started, start };
  }

  it("keeps every chat while the folder is gone, whatever is written, and sends it once the folder is back", async () => {
    const { client, copier, look } = await inStep(3);
    fs.renameSync(workspace(), away());

    fs.appendFileSync(localLog(chatNamed(0)), logLine(1));
    await copier()?.chats.sendGroup(chatNamed(0));
    await look();
    await copier()?.chats.takeInGroup(chatNamed(1));

    expect(listed()).toEqual(chatsNamed(3));
    expect(fs.existsSync(workspace())).toBe(false);
    expect(await copier()?.status()).toMatchObject({
      folderMissing: true,
      toSend: 1,
    });

    fs.renameSync(away(), workspace());
    await look();
    await client.settled();
    expect(read(dataDir("chats", chatNamed(0), mine))).toBe(
      logLine(0) + logLine(1),
    );
    expect(listed()).toEqual(chatsNamed(3));
    expect(await copier()?.status()).toMatchObject({
      folderMissing: false,
      toSend: 0,
    });
  });

  it("keeps every chat, and makes no folder, where the copier starts with the folder gone", async () => {
    const { client, start } = await inStep(3);
    client.stop();
    fs.renameSync(workspace(), away());

    const again = start();
    await again.client.settled();

    expect(listed()).toEqual(chatsNamed(3));
    expect(fs.existsSync(workspace())).toBe(false);
  });

  it("makes no folder to watch while the folder is gone", async () => {
    fs.rmSync(workspace(), { recursive: true });
    const { client } = copierAndClient({ watch: true });
    await client.lookedOnce();
    expect(fs.existsSync(workspace())).toBe(false);
  });

  it("follows a chat gone from a folder whose record the service keeps as a placeholder", async () => {
    const { look } = await inStep(2);
    fs.renameSync(
      dataDir("workspace.json"),
      placeholderOf(dataDir("workspace.json")),
    );
    fs.rmSync(dataDir("chats", chatNamed(0)), { recursive: true });
    await look();
    expect(listed()).toEqual([chatNamed(1)]);
  });

  it.each([
    "a look",
    "a message written in one",
    "the next launch's first look",
  ])(
    "keeps every chat where the folder is emptied but for its record, found by %s",
    async (by) => {
      const started = await inStep(3);
      fs.rmSync(dataDir("chats"), { recursive: true });
      fs.mkdirSync(dataDir("chats"));
      const chat = chatNamed(0);
      let { client, copier, look } = started;
      if (by === "a look") {
        await look();
      } else if (by === "a message written in one") {
        fs.appendFileSync(localLog(chat), logLine(1));
        await copier()?.chats.sendGroup(chat);
      } else {
        client.stop();
        ({ client, copier, look } = started.start());
        await client.settled();
      }
      expect(listed()).toEqual(chatsNamed(3));
      expect(
        (await copier()?.status())?.failed.map((each) => each.chat),
      ).toEqual(chatsNamed(3));
    },
  );

  it("still keeps them once more new chats are in the folder than it lost, and is in step again once it has them back", async () => {
    const { client, copier, look } = await inStep(3);
    fs.renameSync(dataDir("chats"), away());
    fs.mkdirSync(dataDir("chats"));
    await look();
    fs.appendFileSync(localLog(chatNamed(0)), logLine(1));
    const after = [4, 5, 6, 7].map((n) => chatNamed(n));
    for (const chat of after) {
      write(localLog(chat), logLine(0));
    }
    await client.settled();
    await look();

    expect(fs.readdirSync(dataDir("chats")).toSorted()).toEqual(after);
    expect(listed()).toEqual([...chatsNamed(3), ...after]);

    for (const chat of chatsNamed(3)) {
      fs.renameSync(path.join(away(), chat), dataDir("chats", chat));
    }
    await look();
    await client.settled();
    expect(read(dataDir("chats", chatNamed(0), mine))).toBe(
      logLine(0) + logLine(1),
    );
    expect((await copier()?.status())?.failed).toEqual([]);

    // Deleted on another computer since, so followed as any is.
    fs.rmSync(dataDir("chats", chatNamed(0)), { recursive: true });
    await look();
    expect(listed()).not.toContain(chatNamed(0));
  });

  it.each([
    { count: 2, gone: 2 },
    { count: 6, gone: 3 },
  ])(
    "follows $gone of $count chats another computer deleted at once",
    async ({ count, gone }) => {
      const { look } = await inStep(count);
      for (const chat of chatsNamed(gone)) {
        fs.rmSync(dataDir("chats", chat), { recursive: true });
      }
      await look();
      expect(listed()).toEqual(chatsNamed(count).slice(gone));
      expect(fs.readdirSync(local().removedDir).toSorted()).toEqual(
        chatsNamed(gone),
      );
    },
  );

  it("takes the chats another computer purged together as deleted, though they were most of them", async () => {
    const { client, copier, look } = await inStep(4);
    const gone = chatsNamed(3);
    for (const chat of gone) {
      await purgeChat(dataDir("devices"), ChatIdSchema.parse(chat));
      fs.rmSync(dataDir("chats", chat), { recursive: true });
    }
    const held: string[] = [];
    client.onHeldChats((chats) => {
      held.push(...chats);
    });
    await look();
    await vi.waitFor(() => {
      expect(held.toSorted()).toEqual(gone);
    });
    expect((await copier()?.status())?.failed).toEqual([]);
    expect(fs.existsSync(local().unlistedDir)).toBe(false);
  });

  it("keeps the last chat where the folder is emptied of its record too", async () => {
    const { look } = await inStep(1);
    fs.rmSync(dataDir(), { recursive: true });
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    await look();
    expect(listed()).toEqual(chatsNamed(1));
  });

  it("brings back the chats a look moved aside as the service took the folder away chat by chat, and sends no part of one", async () => {
    const { client, look } = await inStep(8);
    for (const chat of chatsNamed(3)) {
      fs.rmSync(dataDir("chats", chat), { recursive: true });
      await look();
    }
    expect(listed()).toHaveLength(5);

    fs.renameSync(workspace(), away());
    await look();
    expect(listed()).toEqual(chatsNamed(8));

    // Back without the three, so one said more in is not begun there again
    // with only this computer's half of it.
    fs.renameSync(away(), workspace());
    fs.appendFileSync(localLog(chatNamed(0)), logLine(1));
    await look();
    await client.settled();
    expect(fs.existsSync(dataDir("chats", chatNamed(0)))).toBe(false);
    expect(listed()).toEqual(chatsNamed(8));
  });

  it("takes a chat deleted here while the folder is gone out of it once it is back", async () => {
    const { client, look } = await inStep(3);
    fs.renameSync(workspace(), away());
    const chat = chatNamed(0);
    writeTrashedNote(machineDir(), chat);
    fs.rmSync(path.join(local().chatsDir, chat), { recursive: true });
    await client.settled();

    fs.renameSync(away(), workspace());
    await look();
    await client.settled();
    expect(fs.existsSync(dataDir("chats", chat))).toBe(false);
    expect(listed()).toEqual([chatNamed(1), chatNamed(2)]);
  });

  it("sends a chat it kept that is deleted here and put back", async () => {
    const { client, look } = await inStep(3);
    fs.rmSync(dataDir("chats"), { recursive: true });
    fs.mkdirSync(dataDir("chats"));
    await look();
    const chat = chatNamed(0);
    writeTrashedNote(machineDir(), chat);
    fs.renameSync(path.join(local().chatsDir, chat), away());
    await client.settled();

    removeTrashedNote(machineDir(), chat);
    fs.renameSync(away(), path.join(local().chatsDir, chat));
    removeTrashedNote(machineDir(), chat);
    await client.settled();
    expect(read(dataDir("chats", chat, mine))).toBe(logLine(0));
    expect(read(dataDir("chats", chat, theirs))).toBe(theirLine);
  });
});

/**
 * Another computer purged the chat and took its folder out. Until main has
 * said whether a copy here holds something that purge had not read
 * (`copiesStay`), the copier does nothing with it that can't be undone.
 */
describe("a chat another computer purged", () => {
  const CHAT_ID = ChatIdSchema.parse(CHAT);
  const theirs = `${sessionId(1)}.${DEVICE_B}.jsonl`;
  const theirLine = recordLine(
    header(0, { device: DEVICE_B, id: sessionId(1) }),
  );
  const own = `${sessionId(1)}.${DEVICE_A}.jsonl`;
  const here = (...parts: string[]) =>
    path.join(local().chatsDir, CHAT, ...parts);

  /**
   * The copier once it has named the chat as one it holds, to a main that
   * listens only then: with the purge here before it starts, or taken in
   * once the chat is in step.
   */
  async function holding(
    purged: "first" | "once in step",
    options?: CopierOptions,
  ) {
    if (purged === "first") {
      await purgeChat(local().devicesDir, CHAT_ID);
    }
    const started = copierAndClient(options);
    await started.client.lookedOnce();
    if (purged === "once in step") {
      await started.client.settled();
      await purgeChat(dataDir("devices"), CHAT_ID);
      await started.copier()?.devices.takeIn(DEVICES_KINDS);
    }
    const held: string[] = [];
    started.client.onHeldChats((chats) => {
      held.push(...chats);
    });
    await vi.waitFor(() => {
      expect(held).toContain(CHAT);
    });
    const look = async () => {
      await started.copier()?.chats.takeIn(chatKinds(DEVICE_A));
      await started.client.settled();
    };
    return { ...started, look };
  }

  it("takes in a copy that turns up, and puts it in the lists only once it stays", async () => {
    write(dataDir("chats", CHAT, theirs), theirLine);
    const { client, copier, look } = await holding("first");
    const arrived = path.join(local().arrivingDir, CHAT, theirs);
    expect(read(arrived)).toBe(theirLine);
    expect(fs.existsSync(here())).toBe(false);
    expect((await copier()?.status())?.arriving).toEqual([]);

    client.judged(CHAT, false);
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await look();
    expect(read(arrived)).toBe(theirLine);
    expect(fs.existsSync(here())).toBe(false);

    client.judged(CHAT, true);
    await vi.waitFor(() => {
      expect(read(here(theirs))).toBe(theirLine);
      expect(read(dataDir("chats", CHAT, theirs))).toBe(theirLine);
    });
  });

  it("follows nothing the folder takes away of it, and sends nothing", async () => {
    write(dataDir("chats", CHAT, theirs), theirLine);
    const picture = path.join("blobs", "sha256-1.png");
    write(dataDir("chats", CHAT, picture), "picture");
    const { copier, look } = await holding("once in step");

    write(here(own), logLine(0));
    await copier()?.chats.sendChanged();
    expect(fs.existsSync(dataDir("chats", CHAT, own))).toBe(false);

    // A drive takes a folder away a file at a time.
    fs.rmSync(dataDir("chats", CHAT, theirs));
    await look();
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await look();

    expect(fs.readdirSync(here()).toSorted()).toEqual(["blobs", own, theirs]);
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
  });

  it("is sent whole once it stays, and again each time the folder lacks some of it", async () => {
    const picture = path.join("blobs", "sha256-1.png");
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", CHAT, picture), "picture");
    write(dataDir("chats", CHAT, own), logLine(0));
    const { client, look } = await holding("once in step");
    fs.appendFileSync(here(own), logLine(1));
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });

    client.judged(CHAT, true);
    const expectWhole = () => {
      expect(read(dataDir("chats", CHAT, own))).toBe(logLine(0) + logLine(1));
      expect(read(dataDir("chats", CHAT, theirs))).toBe(theirLine);
      expect(read(dataDir("chats", CHAT, picture))).toBe("picture");
      expect(read(here(theirs))).toBe(theirLine);
    };
    await vi.waitFor(expectWhole);

    // A purger that has not had the news takes it out again.
    fs.rmSync(dataDir("chats", CHAT, theirs));
    await look();
    expectWhole();
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });
    await look();
    expectWhole();
  });

  // The folder going after files of it were sent is otherwise another
  // device's trash, which is not to be undone by sending more.
  it("is sent once it stays where every file is this computer's and one it sent is gone from here", async () => {
    write(here(own), logLine(0));
    write(here("blobs", "sha256-1.png"), "picture");
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    const { client } = await holding("once in step");
    expect(read(dataDir("chats", CHAT, own))).toBe(logLine(0));
    fs.rmSync(here("blobs"), { recursive: true });
    fs.rmSync(dataDir("chats", CHAT), { recursive: true });

    client.judged(CHAT, true);

    await vi.waitFor(() => {
      expect(read(dataDir("chats", CHAT, own))).toBe(logLine(0));
    });
  });

  it.each([
    { folder: "the folder has none of it", there: false },
    { folder: "the folder has some of it", there: true },
  ])(
    "brings back what an earlier look moved aside only once it stays, where $folder",
    async ({ there }) => {
      write(path.join(local().removedDir, CHAT, own), logLine(0));
      fs.mkdirSync(dataDir("chats"), { recursive: true });
      if (there) {
        write(dataDir("chats", CHAT, theirs), theirLine);
      }
      const { client, look } = await holding("first");
      await look();
      expect(fs.existsSync(here())).toBe(false);

      client.judged(CHAT, true);

      await vi.waitFor(() => {
        expect(read(here(own))).toBe(logLine(0));
        expect(read(dataDir("chats", CHAT, own))).toBe(logLine(0));
      });
    },
  );

  it("is put back from the Trash only once it stays", async () => {
    write(here(own), logLine(0));
    write(path.join(local().trashedFromFolderDir, CHAT, theirs), theirLine);
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    const { client, copier } = await holding("first", { passEveryMs: 5 });
    await copier()?.chats.putBackWaiting();
    expect(fs.existsSync(here(theirs))).toBe(false);

    client.judged(CHAT, true);

    await vi.waitFor(() => {
      expect(read(here(theirs))).toBe(theirLine);
      expect(read(dataDir("chats", CHAT, own))).toBe(logLine(0));
    });
  });

  it("is judged again once more of it is here", async () => {
    await purgeChat(local().devicesDir, CHAT_ID);
    write(dataDir("chats", CHAT, theirs), theirLine);
    const arrived = path.join(local().arrivingDir, CHAT, theirs);
    const { client, copier } = copierAndClient({ passEveryMs: 5 });
    const judged: string[] = [];
    client.onHeldChats(() => {
      const text = fs.existsSync(arrived) ? read(arrived) : "";
      judged.push(text);
      client.judged(CHAT, text === theirLine + theirLine);
    });
    await vi.waitFor(() => {
      expect(judged).toContain(theirLine);
    });
    expect(fs.existsSync(here())).toBe(false);

    fs.appendFileSync(dataDir("chats", CHAT, theirs), theirLine);
    await copier()?.chats.takeInGroup(CHAT);

    await vi.waitFor(() => {
      expect(read(here(theirs))).toBe(theirLine + theirLine);
    });
  });
});

describe("a chat being removed for good", () => {
  const theirs = `${sessionId(1)}.${DEVICE_B}.jsonl`;
  const own = `${sessionId(1)}.${DEVICE_A}.jsonl`;
  const theirLine = recordLine(
    header(0, { device: DEVICE_B, id: sessionId(1) }),
  );

  /** A chat both computers wrote to, in step here and about to be removed, with this computer's purge of it written and not sent. */
  async function removing(options?: CopierOptions) {
    write(dataDir("chats", CHAT, theirs), theirLine);
    write(dataDir("chats", CHAT, own), logLine(0));
    const started = copierAndClient(options);
    await started.client.settled();
    await purgeChat(local().devicesDir, ChatIdSchema.parse(CHAT), {}, DEVICE_A);
    fs.mkdirSync(path.join(local().removingDir, CHAT), { recursive: true });
    return started;
  }

  it("is gone from the workspace folder in the end where the copier ended as it went", async () => {
    const { client, connects, crash } = await removing();
    let isPurgeSent = false;
    const { rm } = fs.promises;
    vi.spyOn(fs.promises, "rm").mockImplementation(async (target, options) => {
      if (target === dataDir("chats", CHAT)) {
        vi.restoreAllMocks();
        isPurgeSent = fs.existsSync(
          dataDir("devices", DEVICE_A, "purged.jsonl"),
        );
        await rm(dataDir("chats", CHAT, own));
        crash();
        throw new Error("ended");
      }
      return rm(target, options);
    });
    await expect(client.removeForGood(CHAT, false)).rejects.toThrow();
    // Before anything of the chat went, for the other computers.
    expect(isPurgeSent).toBe(true);
    expect(fs.existsSync(dataDir("chats", CHAT, theirs))).toBe(true);

    await vi.waitFor(() => {
      expect(connects()).toBe(2);
    });
    expect(await client.removeForGood(CHAT, false)).toBe("gone");
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
  });

  it("stays whole where the workspace folder has a line this computer had not read, or one not downloaded", async () => {
    const { client, evicted } = await removing({
      download: () => Promise.reject(new FolderHeldUpError("signed out")),
    });
    const newer = logLine(1).replace(DEVICE_A, DEVICE_B);
    fs.appendFileSync(dataDir("chats", CHAT, theirs), newer);
    evicted.add(dataDir("chats", CHAT, theirs));
    expect(await client.removeForGood(CHAT, false)).toBe("later");
    evicted.clear();
    expect(await client.removeForGood(CHAT, false)).toBe("changed");
    expect(read(dataDir("chats", CHAT, theirs))).toBe(theirLine + newer);
    expect(read(dataDir("chats", CHAT, own))).toBe(logLine(0));
  });

  it("waits while the workspace folder is missing or emptied, and goes once it is back", async () => {
    const { client } = await removing();
    // Its purge is sent already, so only the folder holds it up.
    await client.settled();
    const workspace = path.dirname(dataDir());
    const away = path.join(dir.path, "elsewhere");
    fs.renameSync(workspace, away);
    expect(await client.removeForGood(CHAT, false)).toBe("later");
    fs.mkdirSync(dataDir("chats"), { recursive: true });
    expect(await client.removeForGood(CHAT, false)).toBe("later");

    fs.rmSync(workspace, { recursive: true });
    fs.renameSync(away, workspace);
    expect(await client.removeForGood(CHAT, false)).toBe("gone");
    expect(fs.existsSync(dataDir("chats", CHAT))).toBe(false);
  });

  it("goes where another computer purged it and this one's own purges are half a line a crash left", async () => {
    write(dataDir("chats", CHAT, theirs), theirLine);
    const { client } = copierAndClient();
    await client.settled();
    write(path.join(local().devicesDir, DEVICE_A, "purged.jsonl"), '{"t":"s');
    expect(await client.removeForGood(CHAT, false)).toBe("gone");
  });
});

describe("another device's lines while no window is in front", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const theirLog = () =>
    dataDir("chats", CHAT, `${sessionId(1)}.${DEVICE_B}.jsonl`);
  const theirLine = (seq: number) => logLine(seq).replace(DEVICE_A, DEVICE_B);
  const localLog = () =>
    path.join(local().chatsDir, CHAT, path.basename(theirLog()));

  it("takes in a grown log whose bytes came down after its download was given up on, with nothing more said", async () => {
    // The copier's looks run on intervals and the clock; its file work on real timers.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    write(theirLog(), theirLine(0));
    let asked = 0;
    const { client, copier, evicted } = copierAndClient({
      // The first ask outlives the launcher's wait, as one did while the
      // service took minutes to bring the bytes down.
      download: (file) => {
        asked += 1;
        return asked === 1
          ? Promise.reject(new FolderHeldUpError(file))
          : Promise.resolve();
      },
    });
    await client.lookedOnce();

    fs.appendFileSync(theirLog(), theirLine(1));
    evicted.add(theirLog());
    // The watch on the workspace folder names the chat.
    await copier()?.chats.takeInGroup(CHAT);
    await copier()?.chats.fetched();
    expect(read(localLog())).toBe(theirLine(0));
    // The bytes come down; nothing watched says so.
    evicted.delete(theirLog());

    await vi.advanceTimersByTimeAsync(ms("15 seconds"));
    await copier()?.chats.settled();

    expect(read(localLog())).toBe(theirLine(0) + theirLine(1));
  });

  it.each([
    { other: true, takenInAfterAMinute: true },
    { other: false, takenInAfterAMinute: false },
  ])(
    "looks at the workspace folder every minute while another computer uses it, every five while none does (another: $other)",
    async ({ other, takenInAfterAMinute }) => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
      write(theirLog(), theirLine(0));
      if (other) {
        write(
          dataDir("devices", DEVICE_B, "device.json"),
          JSON.stringify({
            name: "Other Mac",
            platform: "darwin",
            seenAt: new Date().toISOString(),
          }),
        );
      }
      const { client, copier } = copierAndClient();
      await client.lookedOnce();
      // A watch that never says so.
      fs.appendFileSync(theirLog(), theirLine(1));

      // A look reads the folder before it queues a chat, so the queue alone
      // can be settled before the look has started.
      const takenIn = () =>
        vi.waitFor(() => {
          expect(read(localLog())).toBe(theirLine(0) + theirLine(1));
        });
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      if (takenInAfterAMinute) {
        await takenIn();
      } else {
        await copier()?.chats.settled();
        expect(read(localLog())).toBe(theirLine(0));
      }

      await vi.advanceTimersByTimeAsync(ms("4 minutes"));
      await takenIn();
    },
  );
});
