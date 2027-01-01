import {
  type Draft,
  type DraftOp,
  type DraftsSnapshot,
  isLeftEmpty,
} from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/schemas";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDraftStore,
  PHONE_DRAFTS_RECHECK_MS,
  UNSAVED_RETRY_MS,
} from "./draft-store";

vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const CHAT = "2026-10-19-what-s-my-latest-tweet" as ChatId;

/**
 * Midday UTC, so the day the folders are named for is the same wherever the
 * machine running the tests is.
 */
const DAY = Date.parse("2026-10-19T12:00:00.000Z");

/** The folder the workspace is in, as an external disk's top is. */
let disk: string;
let root: string;
/** Where the test's Trash is, outside the workspace. */
let trashDir: string;
/** Whether each move to the Trash could have macOS ask the person, by name. */
let mayPromptFor: Record<string, boolean>;

beforeEach(() => {
  disk = fs.mkdtempSync(path.join(os.tmpdir(), "draft-store-"));
  root = path.join(disk, "Instrument");
  fs.mkdirSync(path.dirname(identityFile()), { recursive: true });
  fs.writeFileSync(identityFile(), "{}");
  mayPromptFor = {};
  trashDir = fs.mkdtempSync(path.join(os.tmpdir(), "draft-store-trash-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(disk, { force: true, recursive: true });
  fs.rmSync(trashDir, { force: true, recursive: true });
});

/** The workspace's own record, which says its folder is there. */
const identityFile = () => path.join(root, ".instrument", "workspace.json");

/** What went to the Trash, by name. */
const trashed = () => fs.readdirSync(trashDir).toSorted();

/** Lets the moves to the Trash a removal started finish. */
const settle = () => new Promise((done) => setImmediate(done));

const draft = (id: string, more: Partial<Draft> = {}): Draft => ({
  createdAt: DAY,
  id,
  updatedAt: DAY,
  words: "",
  ...more,
});

/** A store over the test's folder, with every snapshot it sent. */
async function open() {
  const told: DraftsSnapshot[] = [];
  const onDiskFull = vi.fn<() => void>();
  const store = createDraftStore({
    deviceId: "dev_here",
    moveToTrash: (target, { mayPrompt }) => {
      mayPromptFor[path.basename(target)] = mayPrompt;
      fs.renameSync(target, path.join(trashDir, path.basename(target)));
      return Promise.resolve();
    },
    onChange: (snapshot) => told.push(snapshot),
    onDiskFull,
    rootDir: root,
    timeZone: "UTC",
  });
  await store.load();
  let seq = 0;
  const apply = (...ops: DraftOp[]) => {
    seq += 1;
    store.apply({ client: "window", ops, seq });
  };
  return { apply, onDiskFull, store, told };
}

type Store = Awaited<ReturnType<typeof open>>["store"];

/** A path in the workspace from its folder, with slashes on every system. */
const inWorkspace = (file: string) =>
  path.relative(root, file).split(path.sep).join("/");

/** Every file under the workspace but its own record, by its path there. */
function tree(): string[] {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => file !== identityFile())
    .map(inWorkspace)
    .toSorted();
}

const fileOf = (folder = "2026-10-19") =>
  path.join(root, ".instrument", "drafts", folder, "DRAFT.md");

const read = (folder?: string) => fs.readFileSync(fileOf(folder), "utf8");

describe("a window's ops", () => {
  it("write a draft once there is something in it, in a folder named for the day it was started", async () => {
    const { apply, store, told } = await open();

    apply({ draft: draft("a"), type: "create" });
    expect(tree()).toEqual([]);

    apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip" },
      type: "update",
    });
    expect(tree()).toEqual([".instrument/drafts/2026-10-19/DRAFT.md"]);
    expect(read()).toMatchInlineSnapshot(`
      "---
      id: "a"
      created: 2026-10-19T12:00:00Z
      updated: 2026-10-19T12:00:00Z
      ---

      Plan the trip
      "
    `);
    expect(told.at(-1)).toEqual({
      acks: { window: 2 },
      drafts: store.snapshot().drafts,
    });
  });

  it("take a thrown-away draft away, with what was pasted into it moved to the Trash", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a"), type: "create" });
    const pasted = await store.stage({
      content: Buffer.from("png"),
      draftId: "a",
      itemId: "i",
      name: "image.png",
    });
    apply({
      at: DAY,
      id: "a",
      set: {
        attached: [
          {
            kind: "file",
            mediaType: "image/png",
            name: "image.png",
            path: pasted.path,
            size: pasted.size,
          },
        ],
      },
      type: "update",
    });
    // In the draft's own folder, so it goes with the draft without a line.
    expect(read()).not.toContain("image.png");

    apply({ id: "a", type: "remove" });
    await settle();

    expect(tree()).toEqual([]);
    expect(trashed()).toEqual(["image.png"]);
    expect(mayPromptFor).toEqual({ "image.png": true });
  });

  it("write the asks moved into a draft, and read them back after a relaunch", async () => {
    const { apply } = await open();
    const notes = path.join(root, "notes.md");
    apply({
      draft: draft("a", {
        asks: [
          {
            createdAt: DAY + 5,
            excerpt: "Ship it",
            id: "staged-1",
            instruction: "Is this still true?",
            path: notes,
            target: "line 3",
          },
        ],
      }),
      type: "create",
    });

    expect(read()).toMatchInlineSnapshot(`
      "---
      id: "a"
      created: 2026-10-19T12:00:00Z
      updated: 2026-10-19T12:00:00Z
      asks:
        - file: "workspace:/notes.md"
          target: "line 3"
          excerpt: "Ship it"
          instruction: "Is this still true?"
      ---


      "
    `);
    expect((await open()).store.snapshot().drafts[0]?.asks).toEqual([
      {
        createdAt: DAY,
        excerpt: "Ship it",
        id: "a-ask-0",
        instruction: "Is this still true?",
        path: notes,
        target: "line 3",
      },
    ]);
  });

  it("read a draft holding only a project back as one left with something", async () => {
    const { apply } = await open();
    apply({
      draft: draft("a", { projectId: "house", words: "Plan" }),
      type: "create",
    });
    apply({ at: DAY, id: "a", set: { words: "" }, type: "update" });
    const [readBack] = (await open()).store.snapshot().drafts;
    expect(readBack?.projectId).toBe("house");
    expect(readBack && isLeftEmpty(readBack, { hasTabs: false })).toBe(false);
  });

  it("write what goes with the message as context, and read it back as chips and the composer's", async () => {
    const { apply, store } = await open();
    const plans = path.join(root, "Kitchen plans");
    apply({
      draft: draft("a", {
        context: [
          { chat: CHAT, kind: "chat" },
          { kind: "folder", path: plans },
          { kind: "link", url: "https://example.com/" },
        ],
        words: "Plan",
      }),
      type: "create",
    });
    const pasted = await store.stage({
      content: Buffer.from("png"),
      draftId: "a",
      itemId: "i",
      name: "image.png",
    });
    apply({
      at: DAY,
      id: "a",
      set: {
        attached: [
          {
            kind: "file",
            mediaType: "image/png",
            name: "image.png",
            path: pasted.path,
            size: pasted.size,
          },
        ],
      },
      type: "update",
    });

    expect(read()).toMatchInlineSnapshot(`
      "---
      id: "a"
      created: 2026-10-19T12:00:00Z
      updated: 2026-10-19T12:00:00Z
      context:
        - "instrument://chat/2026-10-19-what-s-my-latest-tweet"
        - "workspace:/Kitchen plans/"
        - "https://example.com/"
      ---

      Plan
      "
    `);

    const reopened = (await open()).store.snapshot().drafts[0];
    const image = {
      kind: "file" as const,
      mediaType: "image/png",
      name: "image.png",
      path: pasted.path,
      size: 3,
    };
    expect(reopened).toEqual(
      draft("a", {
        attached: [image, { kind: "folder", path: plans }],
        folder: path.dirname(pasted.path),
        inFolder: [image],
        context: [
          { chat: CHAT, kind: "chat" },
          { kind: "link", url: "https://example.com/" },
        ],
        words: "Plan",
      }),
    );
  });

  it("keep a file given from elsewhere with no words typed, and take it back out once the person does, after a relaunch", async () => {
    const { apply } = await open();
    const notes = path.join(root, "notes.md");
    fs.writeFileSync(notes, "hi");
    apply({
      draft: draft("a", {
        attached: [
          {
            kind: "file",
            mediaType: "text/markdown",
            name: "notes.md",
            path: notes,
            size: 2,
          },
        ],
      }),
      type: "create",
    });

    const again = await open();
    expect(again.store.snapshot().drafts[0]?.attached).toEqual([
      expect.objectContaining({ kind: "file", path: notes, size: 2 }),
    ]);
    again.apply({
      at: DAY,
      id: "a",
      set: {},
      type: "update",
      unset: ["attached"],
    });
    expect(read()).not.toContain("notes.md");
  });

  it("point a draft being sent at its chat on disk, with the words it is sent with, before they answer", async () => {
    const { apply } = await open();
    apply({
      draft: draft("a", { words: "what's my latest t" }),
      type: "create",
    });

    apply({
      at: DAY,
      chatId: CHAT,
      id: "a",
      type: "claim",
      words: "what's my latest tweet",
    });

    expect(read()).toContain(`sending: instrument://chat/${CHAT}`);
    expect(read()).toContain('sender: "dev_here"');
    expect(read()).not.toContain("chat:");
    expect(read()).toContain("what's my latest tweet");
  });

  it("take the send off again when it fails, the draft the kind it was", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "hi" }), type: "create" });
    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "hi" });

    apply({ id: "a", type: "release" });

    expect(read()).not.toContain("sending:");
    expect(store.snapshot().drafts[0]).toEqual(
      draft("a", { folder: path.dirname(fileOf()), words: "hi" }),
    );
  });

  it("leave a draft another computer has on its way as it is, refusing this one's claim", async () => {
    fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
    fs.writeFileSync(
      fileOf(),
      [
        "---",
        'id: "a"',
        "created: 2026-10-19T12:00:00Z",
        "updated: 2026-10-19T12:00:00Z",
        "sending: instrument://chat/2026-10-19-sent-from-the-laptop",
        'sender: "dev_laptop"',
        "---",
        "",
        "hi",
        "",
      ].join("\n"),
    );
    const { apply } = await open();
    const before = read();

    apply({
      at: DAY + 5000,
      chatId: CHAT,
      id: "a",
      type: "claim",
      words: "hi",
    });

    expect(read()).toBe(before);
  });

  it("list a draft whose ask from another device was let go of unsent, until it is sent", async () => {
    const { apply, store } = await open();
    apply({
      draft: draft("a", {
        chatId: CHAT,
        send: { device: "dev_here", stage: "asked" },
        words: "hi",
      }),
      type: "create",
    });
    expect(store.snapshot().unsentAsks).toBeUndefined();

    apply({ id: "a", type: "release" });
    expect(store.snapshot().unsentAsks).toEqual(["a"]);

    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "hi" });
    expect(store.snapshot().unsentAsks).toBeUndefined();

    // Claimed again for a second try, which fails too.
    apply(
      { id: "a", type: "release" },
      { at: DAY + 1, chatId: CHAT, id: "a", type: "claim", words: "hi" },
    );
    expect(store.snapshot().unsentAsks).toBeUndefined();
    apply({ id: "a", type: "release" });
    expect(store.snapshot().unsentAsks).toEqual(["a"]);
  });

  it("keep front matter another program left", async () => {
    fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
    fs.writeFileSync(
      fileOf(),
      [
        "---",
        'id: "a"',
        "created: 2026-10-19T12:00:00.000Z",
        "updated: 2026-10-19T12:00:00.000Z",
        'state: {"pinned":true,"leftOut":"not a list"}',
        "phone: { color: blue }",
        "---",
        "",
        "Plan",
        "",
      ].join("\n"),
    );
    const { apply, store } = await open();
    expect(store.snapshot().drafts[0]).toEqual(
      draft("a", { folder: path.dirname(fileOf()), words: "Plan" }),
    );

    apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip" },
      type: "update",
    });

    expect(read()).toContain("state:\n  leftOut: not a list\n  pinned: true");
    expect(read()).toContain("phone:");
  });
});

describe("the folder changing under the app", () => {
  it("is not told of the store's own writes", async () => {
    const { apply, store, told } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    const heard = told.length;

    await store.reconcile();

    expect(told).toHaveLength(heard);
  });

  it("reads no draft's file again where none changed", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    apply({ draft: draft("b", { words: "Pack" }), type: "create" });
    await store.reconcile();
    const opened = vi.spyOn(fs.promises, "open");

    await store.reconcile();

    expect(opened).not.toHaveBeenCalled();
  });

  it("never takes in a file read before the store's own write over it", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    fs.writeFileSync(fileOf(), read().replace("Plan", "Plan the trip"));
    // The look opens the file as it is now, and reads it only once the
    // window's next change has been written over it.
    const open_ = fs.promises.open;
    let written = () => {};
    const writing = new Promise<void>((done) => {
      written = done;
    });
    vi.spyOn(fs.promises, "open").mockImplementationOnce(async (...args) => {
      const handle = await open_(...args);
      await writing;
      return handle;
    });

    const looked = store.reconcile();
    await vi.waitFor(
      () => {
        expect(fs.promises.open).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip to Lisbon" },
      type: "update",
    });
    written();
    await looked;

    expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
      "Plan the trip to Lisbon",
    ]);
  });

  it("takes in a draft edited, added, or deleted there", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    fs.writeFileSync(fileOf(), read().replace("Plan", "Plan the trip"));
    fs.mkdirSync(path.join(root, ".instrument", "drafts", "copied in"));
    fs.writeFileSync(
      path.join(root, ".instrument", "drafts", "copied in", "DRAFT.md"),
      '---\nid: "b"\ncreated: 2026-10-19T13:00:00.000Z\n---\n\nFrom the phone\n',
    );

    await store.reconcile();
    expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
      "Plan the trip",
      "From the phone",
    ]);

    fs.rmSync(fileOf());
    await store.reconcile();
    expect(store.snapshot().drafts.map((entry) => entry.id)).toEqual(["b"]);
  });

  // What the inbox once showed as Draft on a chat that had just been
  // started: the draft was pointed at its chat behind the store's back, and
  // the change the watcher found for it read as one made elsewhere.
  it("never brings back a draft finished", async () => {
    const { apply, store } = await open();
    apply({
      draft: draft("a", { words: "what's my latest tweet" }),
      type: "create",
    });
    apply({
      at: DAY,
      chatId: CHAT,
      id: "a",
      type: "claim",
      words: "what's my latest tweet",
    });
    const copy = read();
    apply({ id: "a", messageId: "m1", type: "sent" });
    apply({ id: "a", type: "finish" });

    await store.reconcile();
    expect(store.snapshot().drafts).toEqual([]);

    // A sync engine bringing back its copy of the file.
    fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
    fs.writeFileSync(fileOf(), copy);
    await store.reconcile();

    expect(store.snapshot().drafts).toEqual([]);
    expect(tree()).toEqual([]);
  });

  it("leaves a draft this app has on its way on its way, whatever its file says meanwhile", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "hi" }), type: "create" });
    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "hi" });
    // Another device's launch finding the send unfinished.
    fs.writeFileSync(
      fileOf(),
      read()
        .replace(`sending: instrument://chat/${CHAT}\n`, "")
        .replace("hi", "hi there"),
    );

    await store.reconcile();

    const [sending] = store.snapshot().drafts;
    expect(sending).toMatchObject({
      send: { chatId: CHAT, stage: "sending" },
      words: "hi there",
    });
    expect(sending?.chatId).toBeUndefined();
  });

  it("reads a conflict copy beside its original as the one draft, leaving the copy where it is", async () => {
    const { apply } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    fs.copyFileSync(fileOf(), fileOf().replace("DRAFT.md", "DRAFT 2.md"));

    const again = await open();

    expect(again.store.snapshot().drafts).toHaveLength(1);
    expect(tree()).toHaveLength(2);
  });
});

describe("the drafts folder behind every window", () => {
  // A file in a folder inside a draft's folder is deeper than the watchers
  // reach, as a sync event the system dropped is never heard: only a read
  // of the folder finds it. On macOS a folder's watch also hears a write
  // two folders down, so nothing there is left for the timer to find.
  it.skipIf(process.platform === "darwin").each([
    { found: 1, hasPhone: true },
    { found: 0, hasPhone: false },
  ])(
    "is read on a timer only once a phone has used the workspace (phone: $hasPhone)",
    async ({ found, hasPhone }) => {
      const notes = path.join(
        root,
        ".instrument",
        "drafts",
        "2026-10-19",
        "notes",
      );
      fs.mkdirSync(notes, { recursive: true });
      const { store } = await open();
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      let heard = 0;
      const stop = store.watch(
        () => {
          heard += 1;
        },
        { hasPhone: () => Promise.resolve(hasPhone) },
      );
      try {
        // The watchers' first reads, and the one after a phone is found.
        await new Promise((done) => setTimeout(done, 600));
        heard = 0;
        fs.writeFileSync(path.join(notes, "list.txt"), "milk\n");
        await new Promise((done) => setTimeout(done, 600));
        expect(heard).toBe(0);

        vi.advanceTimersByTime(PHONE_DRAFTS_RECHECK_MS);
        await new Promise((done) => setTimeout(done, 600));
        expect(heard).toBe(found);
      } finally {
        stop();
        vi.useRealTimers();
      }
    },
  );

  it("stops waiting for a phone when the watch stops", async () => {
    const { store } = await open();
    let asked: AbortSignal | undefined;
    const stop = store.watch(() => {}, {
      hasPhone: (signal) => {
        asked = signal;
        return new Promise<boolean>(() => {});
      },
    });
    expect(asked?.aborted).toBe(false);
    stop();
    expect(asked?.aborted).toBe(true);
  });
});

describe("what the folder has that the store has not read yet", () => {
  it("is taken in before a window's change is written over it", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    // Another device files the draft under a project, and its file arrives
    // before the watcher has said so.
    fs.writeFileSync(
      fileOf(),
      read().replace("---\n\nPlan", 'project: "travel"\n---\n\nPlan'),
    );

    apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip" },
      type: "update",
    });

    expect(store.snapshot().drafts[0]).toMatchObject({
      projectId: "travel",
      words: "Plan the trip",
    });
    expect(read()).toContain('project: "travel"');
  });

  it("leaves a draft whose file cannot be read for the moment as it was", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    // An editor partway through a save that is not atomic.
    fs.writeFileSync(fileOf(), "");

    await store.reconcile();

    expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
      "Plan",
    ]);
  });

  it("takes in a draft another device has on its way as on its way", async () => {
    const { store } = await open();
    fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
    fs.writeFileSync(
      fileOf(),
      `---\nid: "a"\ncreated: 2026-10-19T12:00:00.000Z\nsending: instrument://chat/${CHAT}\n---\n\nhi\n`,
    );

    await store.reconcile();

    const [sending] = store.snapshot().drafts;
    expect(sending).toMatchObject({ send: { chatId: CHAT, stage: "sending" } });
    expect(sending?.chatId).toBeUndefined();
  });
});

describe("the workspace's folder going away", () => {
  it("keeps every draft and the words typed meanwhile, and saves them once it is back", async () => {
    const { apply, store } = await open();
    const words = () => store.snapshot().drafts.map((entry) => entry.words);
    apply(
      { draft: draft("a", { words: "Plan" }), type: "create" },
      { draft: draft("b", { words: "Buy paint" }), type: "create" },
    );

    // As a disk unplugged, and then made again at the same path by what else
    // the app writes in the workspace.
    fs.renameSync(root, `${root} away`);
    fs.mkdirSync(path.join(root, ".instrument", "devices"), {
      recursive: true,
    });
    apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip" },
      type: "update",
    });
    await store.reconcile();
    expect(words()).toEqual(["Plan the trip", "Buy paint"]);

    fs.rmSync(root, { recursive: true });
    fs.renameSync(`${root} away`, root);
    await store.reconcile();
    expect(words()).toEqual(["Plan the trip", "Buy paint"]);
    store.saveUnsaved();
    expect(read()).toContain("Plan the trip");
  });

  /** A draft saying "Plan", with "Plan the trip" typed in it while the folder is away. */
  async function typedWhileAway() {
    const opened = await open();
    opened.apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    fs.renameSync(root, `${root} away`);
    opened.apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip" },
      type: "update",
    });
    return opened;
  }

  it.each([
    ["the next look at the folder", (store: Store) => store.reconcile()],
    ["the next save", (store: Store) => Promise.resolve(store.saveUnsaved())],
  ])(
    "keeps the words typed and those another computer wrote meanwhile, at %s",
    async (_when, back) => {
      const { store } = await typedWhileAway();
      fs.renameSync(`${root} away`, root);
      fs.writeFileSync(fileOf(), read().replace("Plan", "Plan B"));

      await back(store);

      expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
        "Plan the trip",
      ]);
      expect(read()).toContain("Plan the trip");
      expect(
        fs.readFileSync(fileOf().replace("DRAFT.md", "DRAFT 2.md"), "utf8"),
      ).toContain("Plan B");
    },
  );

  it("leaves what another computer wrote under its own name while the disk has no room for the words typed", async () => {
    const { store } = await typedWhileAway();
    fs.renameSync(`${root} away`, root);
    fs.writeFileSync(fileOf(), read().replace("Plan", "Plan B"));
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
    });

    await store.reconcile();
    await store.reconcile();
    write.mockRestore();

    expect(tree()).toEqual([".instrument/drafts/2026-10-19/DRAFT.md"]);
    expect(read()).toContain("Plan B");
    expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
      "Plan the trip",
    ]);
    store.saveUnsaved();
    expect(read()).toContain("Plan the trip");
  });

  it("keeps the words typed when the draft's folder has another name once it is back", async () => {
    const { store } = await typedWhileAway();
    fs.renameSync(`${root} away`, root);
    fs.renameSync(path.dirname(fileOf()), path.dirname(fileOf("Trip")));

    await store.reconcile();

    expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
      "Plan the trip",
    ]);
    expect(tree()).toEqual([".instrument/drafts/Trip/DRAFT.md"]);
    expect(read("Trip")).toContain("Plan the trip");
  });

  it("says a draft is not saved until it is, or has nothing in it", async () => {
    const { apply, store } = await typedWhileAway();
    expect(store.hasUnsaved()).toBe(true);
    fs.renameSync(`${root} away`, root);
    store.saveUnsaved();
    expect(store.hasUnsaved()).toBe(false);

    fs.renameSync(root, `${root} away`);
    apply({ draft: draft("b", { words: "Buy paint" }), type: "create" });
    expect(store.hasUnsaved()).toBe(true);
    apply({ at: DAY, id: "b", set: { words: "" }, type: "update" });
    expect(store.hasUnsaved()).toBe(false);
  });

  it("takes a draft thrown away meanwhile out of the folder once it is back", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    fs.renameSync(root, `${root} away`);
    apply({ id: "a", type: "remove" });
    fs.renameSync(`${root} away`, root);

    await store.reconcile();

    expect(store.snapshot().drafts).toEqual([]);
    expect(tree()).toEqual([]);
  });
});

describe("a draft whose file is gone", () => {
  it("stays while it has words not saved yet, and is saved again", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Plan" }), type: "create" });
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw Object.assign(new Error("I/O error"), { code: "EIO" });
    });
    apply({
      at: DAY,
      id: "a",
      set: { words: "Plan the trip" },
      type: "update",
    });
    write.mockRestore();
    fs.rmSync(path.dirname(fileOf()), { recursive: true });

    await store.reconcile();
    store.saveUnsaved();

    expect(store.snapshot().drafts.map((entry) => entry.id)).toEqual(["a"]);
    expect(read()).toContain("Plan the trip");
  });

  it.skipIf(process.platform === "win32")(
    "stays while its folder can't be looked in",
    async () => {
      const { apply, store } = await open();
      apply({ draft: draft("a", { words: "Plan" }), type: "create" });
      const dir = path.dirname(fileOf());
      fs.chmodSync(dir, 0o000);
      try {
        await store.reconcile();
      } finally {
        fs.chmodSync(dir, 0o755);
      }

      expect(store.snapshot().drafts.map((entry) => entry.id)).toEqual(["a"]);
    },
  );
});

describe("a sync engine's conflict copy", () => {
  /** A draft, and a copy of its file beside it under a conflict copy's name. */
  async function copied(name: string) {
    const { apply } = await open();
    apply({ draft: draft("a", { words: "mine" }), type: "create" });
    const copy = path.join(path.dirname(fileOf()), name);
    fs.writeFileSync(copy, read().replace("mine", "theirs"));
    return copy;
  }

  it.each(["DRAFT 2.md", "DRAFT (conflicted copy).md"])(
    "named %j is never the draft",
    async (name) => {
      await copied(name);
      const { store } = await open();
      expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
        "mine",
      ]);
      await store.reconcile();
      expect(store.snapshot().drafts.map((entry) => entry.words)).toEqual([
        "mine",
      ]);
    },
  );

  it("goes with the draft when the draft is thrown away", async () => {
    const copy = await copied("DRAFT 2.md");
    const { apply, store } = await open();

    apply({ id: "a", type: "remove" });
    await store.reconcile();

    expect(fs.existsSync(copy)).toBe(false);
    expect(store.snapshot().drafts).toEqual([]);
    expect(trashed()).toEqual(["DRAFT 2.md"]);
    expect(
      fs.readFileSync(path.join(trashDir, "DRAFT 2.md"), "utf8"),
    ).toContain("theirs");
    expect(fs.existsSync(path.dirname(copy))).toBe(false);
  });

  it("goes to the Trash when it arrives after the draft was sent, and never shows as a draft meanwhile", async () => {
    const { apply, store, told } = await open();
    apply({ draft: draft("a", { words: "mine" }), type: "create" });
    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "mine" });
    const theirs = read().replace("mine", "theirs");
    apply({ id: "a", messageId: "m1", type: "sent" });
    apply({ id: "a", type: "finish" });
    await store.reconcile();

    const copy = path.join(path.dirname(fileOf()), "DRAFT 2.md");
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.writeFileSync(copy, theirs);
    told.length = 0;
    await store.reconcile();
    await store.reconcile();

    expect(told.flatMap((snapshot) => snapshot.drafts)).toEqual([]);
    expect(trashed()).toEqual(["DRAFT 2.md"]);
    expect(tree()).toEqual([]);
  });
});

describe("a paste into a draft", () => {
  const PNG = Buffer.from("not really a png");

  it("lands in the draft's own folder, made for it, the second of one name numbered", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d1"), type: "create" });
    const first = await store.stage({
      content: PNG,
      draftId: "d1",
      itemId: "a",
      name: "image.png",
    });
    const second = await store.stage({
      content: PNG,
      draftId: "d1",
      itemId: "b",
      name: "image.png",
    });

    expect(inWorkspace(path.dirname(first.path))).toBe(
      ".instrument/drafts/2026-10-19",
    );
    expect(path.dirname(second.path)).toBe(path.dirname(first.path));
    expect(path.basename(second.path)).toBe("image 2.png");
    expect(first.size).toBe(16);
  });

  it("rewrites an item handed over again rather than adding a copy", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d2"), type: "create" });
    const stage = () =>
      store.stage({
        content: PNG,
        draftId: "d2",
        itemId: "a",
        name: "notes.txt",
      });
    const first = await stage();
    expect((await stage()).path).toBe(first.path);
    expect(tree()).toEqual([
      ".instrument/drafts/2026-10-19/DRAFT.md",
      ".instrument/drafts/2026-10-19/notes.txt",
    ]);
  });

  it("moves files main wrote into the draft's folder, numbering a name it has", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d4"), type: "create" });
    await store.stage({
      content: PNG,
      draftId: "d4",
      itemId: "a",
      name: "IMG_1.jpg",
    });
    const picked = fs.mkdtempSync(path.join(os.tmpdir(), "draft-store-pick-"));
    const photo = path.join(picked, "IMG_1.jpg");
    const video = path.join(picked, "IMG_2.mov");
    fs.writeFileSync(photo, "photo");
    fs.writeFileSync(video, "a video");

    const moved = await store.stageFiles("d4", [photo, video]);

    expect(moved.map((file) => inWorkspace(file.path))).toEqual([
      ".instrument/drafts/2026-10-19/IMG_1 2.jpg",
      ".instrument/drafts/2026-10-19/IMG_2.mov",
    ]);
    expect(moved.map((file) => file.size)).toEqual([5, 7]);
    expect(fs.readdirSync(picked)).toEqual([]);
    fs.rmSync(picked, { force: true, recursive: true });
  });

  it.each(["../escape.png", "a/b.png", "..", ""])(
    "refuses %j as a name",
    async (name) => {
      const { apply, store } = await open();
      apply({ draft: draft("d1"), type: "create" });
      await expect(
        store.stage({ content: PNG, draftId: "d1", itemId: "a", name }),
      ).rejects.toThrow();
    },
  );

  it("leaves nothing behind when the disk fills partway through it, and says the disk is full", async () => {
    const { apply, onDiskFull, store } = await open();
    apply({ draft: draft("d6", { words: "see this" }), type: "create" });
    vi.spyOn(fs.promises, "writeFile").mockImplementationOnce((file) => {
      fs.writeFileSync(file as string, "not re");
      return Promise.reject(
        Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" }),
      );
    });
    const paste = () =>
      store.stage({
        content: PNG,
        draftId: "d6",
        itemId: "a",
        name: "a.png",
      });

    await expect(paste()).rejects.toThrow("ENOSPC");
    expect(tree()).toEqual([".instrument/drafts/2026-10-19/DRAFT.md"]);
    expect(onDiskFull).toHaveBeenCalledOnce();

    expect(path.basename((await paste()).path)).toBe("a.png");
  });

  it("is under its own name only once whole, and what a crash left of one is gone at the next launch", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d7", { words: "see this" }), type: "create" });
    const folder = path.dirname(fileOf());
    const write = fs.promises.writeFile;
    let left: string[] = [];
    vi.spyOn(fs.promises, "writeFile").mockImplementationOnce(
      async (file, data) => {
        await write(file, "not re");
        left = fs.readdirSync(folder).filter((name) => name !== "DRAFT.md");
        await write(file, data);
      },
    );
    await store.stage({
      content: PNG,
      draftId: "d7",
      itemId: "a",
      name: "a.png",
    });
    expect(left).toHaveLength(1);
    expect(left).not.toContain("a.png");

    fs.writeFileSync(path.join(folder, left[0] ?? ""), "not re");
    const next = await open();
    expect(next.store.snapshot().drafts[0]?.words).toBe("see this");
    expect(fs.readdirSync(folder).toSorted()).toEqual(["DRAFT.md", "a.png"]);
  });

  it("takes another name when a file takes its own while it is written", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d8", { words: "see this" }), type: "create" });
    const folder = path.dirname(fileOf());
    const write = fs.promises.writeFile;
    vi.spyOn(fs.promises, "writeFile").mockImplementationOnce(
      async (file, data) => {
        fs.writeFileSync(path.join(folder, "a.png"), "the person's own");
        await write(file, data);
      },
    );
    const { path: at } = await store.stage({
      content: PNG,
      draftId: "d8",
      itemId: "a",
      name: "a.png",
    });

    expect(path.basename(at)).toBe("a 2.png");
    expect(fs.readFileSync(path.join(folder, "a.png"), "utf8")).toBe(
      "the person's own",
    );
  });

  it("goes with its draft even when the draft was thrown away before it said so", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d3", { words: "see this" }), type: "create" });
    await store.stage({
      content: PNG,
      draftId: "d3",
      itemId: "a",
      name: "a.png",
    });

    apply({ id: "d3", type: "remove" });
    await settle();

    expect(tree()).toEqual([]);
    expect(trashed()).toEqual(["a.png"]);
  });

  it("refuses a draft the store does not have", async () => {
    const { store } = await open();
    await expect(
      store.stage({ content: PNG, draftId: "gone", itemId: "a", name: "a" }),
    ).rejects.toThrow();
  });

  it("numbers two pastes of one name made at once", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d4"), type: "create" });
    const paste = (itemId: string) =>
      store.stage({ content: PNG, draftId: "d4", itemId, name: "image.png" });
    const both = await Promise.all([paste("a"), paste("b")]);

    expect(both.map((each) => path.basename(each.path))).toEqual([
      "image.png",
      "image 2.png",
    ]);
  });

  it("leaves nothing in the workspace when its draft is thrown away as it is written", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("d5", { words: "see this" }), type: "create" });
    const pasting = store.stage({
      content: PNG,
      draftId: "d5",
      itemId: "a",
      name: "a.png",
    });
    apply({ id: "d5", type: "remove" });

    await expect(pasting).rejects.toThrow();
    // Whether the write opened the file before the removal is up to the
    // thread pool: opened first, the file keeps the folder and goes to the
    // Trash; not yet, the removal takes the empty folder and the write fails.
    expect(trashed().filter((name) => name !== "a.png")).toEqual([]);
    expect(tree()).toEqual([]);
  });
});

describe("a file copied into a draft", () => {
  /** A store with a draft, and a file outside the workspace to copy into it. */
  async function lent() {
    const opened = await open();
    opened.apply({ draft: draft("c1", { words: "see this" }), type: "create" });
    const from = path.join(disk, "IMG_1.mov");
    fs.writeFileSync(from, "a video");
    const stage = () =>
      opened.store.stage({
        content: { path: from },
        draftId: "c1",
        itemId: "a",
        name: "IMG_1.mov",
      });
    return { ...opened, from, stage };
  }

  it("is in the draft's folder, its original where it was, and is not copied again for a box drawn again", async () => {
    const { from, stage } = await lent();
    const copyFile = vi.spyOn(fs.promises, "copyFile");
    const [first, again] = await Promise.all([stage(), stage()]);
    expect(fs.readFileSync(from, "utf8")).toBe("a video");
    // Its owner deletes it.
    fs.rmSync(from);
    const later = await stage();

    expect([again, later]).toEqual([first, first]);
    expect(copyFile).toHaveBeenCalledOnce();
    expect(path.relative(root, first.path)).toBe(
      path.join(".instrument", "drafts", "2026-10-19", "IMG_1.mov"),
    );
    expect(first.size).toBe(7);
  });

  it("keeps a name as long as a file's name can be", async () => {
    const { from, store } = await lent();
    const name = `${"a".repeat(251)}.mov`;
    const { path: at } = await store.stage({
      content: { path: from },
      draftId: "c1",
      itemId: "b",
      name,
    });
    expect(path.basename(at)).toBe(name);
  });

  it("stays a file when it has a draft's name", async () => {
    const { from, store } = await lent();
    const { path: at } = await store.stage({
      content: { path: from },
      draftId: "c1",
      itemId: "b",
      name: "DRAFT.md",
    });
    await store.reconcile();
    expect(store.snapshot().drafts).toMatchObject([
      { id: "c1", inFolder: [{ kind: "file", path: at }] },
    ]);
  });

  it("is the draft's after a relaunch even with a name system files have", async () => {
    const { apply, from, store } = await lent();
    const { path: at, size } = await store.stage({
      content: { path: from },
      draftId: "c1",
      itemId: "b",
      name: ".env",
    });
    const env = { mediaType: "text/plain", name: ".env", path: at, size };
    apply({
      at: DAY,
      id: "c1",
      items: [{ kind: "file", ...env }],
      type: "attach",
    });
    // One nobody gave the draft.
    fs.writeFileSync(path.join(path.dirname(at), ".DS_Store"), "");

    const { store: next } = await open();
    const paths = (items: Draft["attached"]) => items?.map((item) => item.path);
    const [found] = next.snapshot().drafts;
    expect(paths(found?.attached)).toEqual([at]);
    expect(paths(found?.inFolder)).toEqual([at]);
  });

  /** Runs `partway` as the next copy is being made, before it is whole. */
  const duringCopy = (partway: () => Promise<void> | void) => {
    const copy = fs.promises.copyFile;
    vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(
      async (from, to) => {
        await partway();
        await copy(from, to);
      },
    );
  };

  it("is on its draft while it is copied, through a look at the folder, and what the draft was given once it lands", async () => {
    const { from, stage, store, told } = await lent();
    const [before] = store.snapshot().drafts;
    let partway: Draft | undefined;
    duringCopy(async () => {
      partway = store.snapshot().drafts[0];
      // Another device's edit is taken in from the file.
      fs.writeFileSync(fileOf(), read().replace("see this", "see that"));
      await store.reconcile();
      expect(store.snapshot().drafts).toMatchObject([
        { copying: partway?.copying, words: "see that" },
      ]);
    });
    const { path: at } = await stage();

    expect(partway).toEqual({
      ...before,
      copying: [
        {
          from,
          id: "a",
          mediaType: "video/quicktime",
          name: "IMG_1.mov",
          size: 7,
        },
      ],
      folder: path.dirname(at),
    });
    expect(read()).not.toContain(from);
    // No window is told of the draft with neither, nor with both.
    const states = told.flatMap(({ drafts: [each] }) =>
      each === undefined
        ? []
        : [
            `${each.copying?.length ?? 0} copying, ${each.attached?.length ?? 0} attached`,
          ],
    );
    expect(states.slice(states.indexOf("1 copying, 0 attached"))).toEqual([
      "1 copying, 0 attached",
      "1 copying, 0 attached",
      "0 copying, 1 attached",
    ]);
    expect(store.snapshot().drafts[0]?.attached).toMatchObject([
      { kind: "file", name: "IMG_1.mov", path: at, size: 7 },
    ]);
  });

  it("is its draft's last copy, as of now until it is whole and from then on as of then", async () => {
    const { stage, store } = await lent();
    const clock = vi.spyOn(Date, "now").mockReturnValue(DAY);
    expect(store.lastCopyAt("c1")).toBeUndefined();
    duringCopy(() => {
      clock.mockReturnValue(DAY + 1000);
      expect(store.lastCopyAt("c1")).toBe(DAY + 1000);
      clock.mockReturnValue(DAY + 2000);
    });
    await stage();
    clock.mockReturnValue(DAY + 3000);
    expect(store.lastCopyAt("c1")).toBe(DAY + 2000);
  });

  it("is not the draft's once the person takes it out partway through", async () => {
    const { apply, stage, store } = await lent();
    duringCopy(() => {
      apply({ at: DAY, copies: ["a"], id: "c1", paths: [], type: "detach" });
      expect(store.snapshot().drafts[0]).not.toHaveProperty("copying");
    });
    await stage();
    expect(store.snapshot().drafts[0]).not.toHaveProperty("attached");
  });

  it("leaves nothing in the workspace when its draft is thrown away partway through", async () => {
    const { apply, stage } = await lent();
    const copy = fs.promises.copyFile;
    vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(
      async (from, to) => {
        fs.writeFileSync(to as string, "a vi");
        apply({ id: "c1", type: "remove" });
        await copy(from, to);
      },
    );
    await expect(stage()).rejects.toThrow("thrown away");
    expect(tree()).toEqual([]);
    expect(trashed()).toEqual(["IMG_1.mov"]);
  });

  it("leaves nothing behind when the disk fills partway through it, and says the disk is full", async () => {
    const { onDiskFull, stage, store } = await lent();
    vi.spyOn(fs.promises, "copyFile").mockImplementationOnce((_from, to) => {
      fs.writeFileSync(to as string, "a vi");
      return Promise.reject(
        Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" }),
      );
    });
    await expect(stage()).rejects.toThrow("ENOSPC");
    expect(tree()).toEqual([".instrument/drafts/2026-10-19/DRAFT.md"]);
    expect(store.snapshot().drafts[0]).not.toHaveProperty("copying");
    expect(onDiskFull).toHaveBeenCalledOnce();
  });
});

describe("a draft's folder as what goes with it", () => {
  /** A draft with words, on disk, and its folder. */
  async function written() {
    const opened = await open();
    opened.apply({ draft: draft("a", { words: "Look" }), type: "create" });
    return { ...opened, dir: path.dirname(fileOf()) };
  }

  it("takes in a file dropped into the folder from outside the app, and lets it go when it is taken out", async () => {
    const { dir, store, told } = await written();
    const dropped = path.join(dir, "quote.pdf");
    fs.writeFileSync(dropped, "%PDF");
    fs.writeFileSync(path.join(dir, ".DS_Store"), "");

    await store.reconcile();
    const quote = {
      kind: "file",
      mediaType: "application/pdf",
      name: "quote.pdf",
      path: dropped,
      size: 4,
    };
    expect(store.snapshot().drafts[0]?.inFolder).toEqual([quote]);
    // Nothing in the folder is written as a line.
    expect(read()).not.toContain("quote.pdf");

    const heard = told.length;
    await store.reconcile();
    expect(told.length).toBe(heard);

    fs.rmSync(dropped);
    await store.reconcile();
    expect(store.snapshot().drafts[0]?.inFolder).toBeUndefined();
  });

  it("keeps the words a window gave it when only the folder changed", async () => {
    const { apply, dir, store } = await written();
    const outside = path.join(root, "notes.txt");
    fs.writeFileSync(outside, "mine");
    apply({
      id: "a",
      set: {
        attached: [
          {
            kind: "file",
            mediaType: "text/plain",
            name: "notes.txt",
            path: outside,
            size: 4,
          },
        ],
      },
      type: "update",
    });
    fs.writeFileSync(path.join(dir, "dropped.png"), "png");

    await store.reconcile();

    const now = store.snapshot().drafts[0];
    expect(now?.attached?.map((item) => item.path)).toEqual([outside]);
    expect(now?.inFolder?.map((item) => item.path)).toEqual([
      path.join(dir, "dropped.png"),
    ]);
  });

  it("moves a file whose chip was taken off to the Trash, and nothing outside the folder", async () => {
    const { dir, store } = await written();
    const dropped = path.join(dir, "quote.pdf");
    fs.writeFileSync(dropped, "%PDF");
    const outside = path.join(root, "notes.txt");
    fs.writeFileSync(outside, "mine");

    await store.trash({ draftId: "a", path: outside });
    await store.trash({ draftId: "a", path: fileOf() });
    await store.trash({ draftId: "a", path: dropped });

    expect(trashed()).toEqual(["quote.pdf"]);
    expect(mayPromptFor).toEqual({ "quote.pdf": true });
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(fileOf())).toBe(true);
  });

  it("keeps a sent draft's folder whole until the draft finishes", async () => {
    const { apply, dir } = await written();
    const sent = path.join(dir, "receipt.pdf");
    fs.writeFileSync(sent, "%PDF");
    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "Look" });
    apply({
      carried: { files: [sent], folders: [] },
      id: "a",
      messageId: "m1",
      type: "sent",
    });
    await settle();

    expect(fs.existsSync(sent)).toBe(true);
    expect(read()).toContain(`sending: instrument://chat/${CHAT}\nsent: "m1"`);
  });

  it("takes what a finished draft's message carried out of its folder, and moves what came later to the Trash", async () => {
    const { apply, dir } = await written();
    const sent = path.join(dir, "receipt.pdf");
    fs.writeFileSync(sent, "%PDF");
    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "Look" });
    apply({
      carried: { files: [sent], folders: [] },
      id: "a",
      messageId: "m1",
      type: "sent",
    });
    // Landed after the send read the folder, so it never went.
    fs.writeFileSync(path.join(dir, "late.pdf"), "%PDF");
    apply({ id: "a", type: "finish" });
    await settle();

    expect(tree()).toEqual([]);
    expect(trashed()).toEqual(["late.pdf"]);
    expect(mayPromptFor).toEqual({ "late.pdf": false });
  });

  it("gives a draft taken back the person again, folder and all", async () => {
    const { apply, dir, store } = await written();
    const sent = path.join(dir, "receipt.pdf");
    fs.writeFileSync(sent, "%PDF");
    apply({ at: DAY, chatId: CHAT, id: "a", type: "claim", words: "Look" });
    apply({
      carried: { files: [sent], folders: [] },
      id: "a",
      messageId: "m1",
      type: "sent",
    });
    apply({ id: "a", type: "release" });
    await store.reconcile();

    const [back] = store.snapshot().drafts;
    expect(back?.send).toBeUndefined();
    expect(back?.inFolder?.map((item) => item.path)).toEqual([sent]);
    expect(read()).not.toContain("sending:");
    expect(read()).not.toContain("sent:");
    expect(trashed()).toEqual([]);
  });

  it.each(["..", "."])(
    "never moves the folder itself or the one around it, by %j",
    async (name) => {
      const { dir, store } = await written();
      await store.trash({ draftId: "a", path: `${dir}/${name}` });
      expect(trashed()).toEqual([]);
      expect(fs.existsSync(fileOf())).toBe(true);
    },
  );

  it("leaves a file another draft in a shared folder still names", async () => {
    const { dir, store } = await written();
    const shared = path.join(dir, "receipt.pdf");
    fs.writeFileSync(shared, "%PDF");
    fs.writeFileSync(
      path.join(dir, "DRAFT 2.md"),
      '---\nid: "b"\ncontext:\n  - "receipt.pdf"\n---\n\nTheirs\n',
    );

    await store.trash({ draftId: "a", path: shared });

    expect(trashed()).toEqual([]);
    expect(fs.existsSync(shared)).toBe(true);
  });
});

describe("a file the app wrote into a draft's folder", () => {
  const sha256 = (bytes: Buffer | string) =>
    createHash("sha256").update(bytes).digest("hex");
  const SCRIPT = Buffer.from("print('prices')\n");

  async function given() {
    const opened = await open();
    opened.apply({ draft: draft("a", { words: "Compare" }), type: "create" });
    const { path: at } = await opened.store.stage({
      content: SCRIPT,
      draftId: "a",
      itemId: "guide-1",
      name: "prices.py",
    });
    return { ...opened, at };
  }

  it("is deleted when taken back, past the Trash, and leaves the person's own file beside it", async () => {
    const { at, store } = await given();
    const own = path.join(path.dirname(at), "notes.txt");
    fs.writeFileSync(own, "mine");
    await store.reconcile();

    expect(
      await store.unstage({
        draftId: "a",
        name: "prices.py",
        sha256: sha256(SCRIPT),
      }),
    ).toBe(true);

    expect(fs.existsSync(at)).toBe(false);
    expect(trashed()).toEqual([]);
    expect(
      store.snapshot().drafts[0]?.inFolder?.map((each) => each.path),
    ).toEqual([own]);
  });

  it("stays once the person changed it", async () => {
    const { at, store } = await given();
    fs.writeFileSync(at, "print('my prices')\n");

    expect(
      await store.unstage({
        draftId: "a",
        name: "prices.py",
        sha256: sha256(SCRIPT),
      }),
    ).toBe(false);

    expect(fs.readFileSync(at, "utf8")).toBe("print('my prices')\n");
  });

  it("is not taken from a draft the store does not have, nor is the draft's own file", async () => {
    const { at, store } = await given();
    expect(
      await store.unstage({
        draftId: "gone",
        name: "prices.py",
        sha256: sha256(SCRIPT),
      }),
    ).toBe(false);
    expect(
      await store.unstage({
        draftId: "a",
        name: "DRAFT.md",
        sha256: sha256(fs.readFileSync(fileOf())),
      }),
    ).toBe(false);
    expect(fs.existsSync(at)).toBe(true);
    expect(fs.existsSync(fileOf())).toBe(true);
  });
});

describe("a draft that could not be written", () => {
  it("is written again until it is saved, with its latest words", async () => {
    const { apply, told } = await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // A file where the drafts folder goes, so none can be made in it.
      const inTheWay = path.join(root, ".instrument", "drafts");
      fs.writeFileSync(inTheWay, "");
      apply({ draft: draft("a", { words: "First" }), type: "create" });
      apply({ at: DAY, id: "a", set: { words: "Second" }, type: "update" });
      vi.advanceTimersByTime(UNSAVED_RETRY_MS);
      expect(tree()).toEqual([".instrument/drafts"]);

      fs.rmSync(inTheWay);
      vi.advanceTimersByTime(UNSAVED_RETRY_MS);

      expect(read()).toContain("Second");
      expect(told.at(-1)?.drafts).toMatchObject([
        { folder: path.dirname(fileOf()), words: "Second" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the disk is full once, however often it is tried again", async () => {
    const { apply, onDiskFull } = await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const writes = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
        throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
      });
      apply({ draft: draft("a", { words: "First" }), type: "create" });
      vi.advanceTimersByTime(3 * UNSAVED_RETRY_MS);
      expect(writes.mock.calls.length).toBeGreaterThan(1);
      expect(onDiskFull).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("discarding", () => {
  it("moves a draft's whole folder to the Trash, and its words with it", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "Left behind" }), type: "create" });
    await store.reconcile();

    await store.discard(["a"]);

    expect(trashed()).toEqual(["2026-10-19"]);
    expect(mayPromptFor).toEqual({ "2026-10-19": false });
    expect(
      fs.readFileSync(path.join(trashDir, "2026-10-19", "DRAFT.md"), "utf8"),
    ).toContain("Left behind");
    expect(store.snapshot().drafts).toEqual([]);
  });

  it("leaves a folder with anything else in it, and words changed elsewhere", async () => {
    const { apply, store } = await open();
    apply({ draft: draft("a", { words: "With a file" }), type: "create" });
    await store.reconcile();
    const extra = path.join(path.dirname(fileOf()), "photo.png");
    fs.writeFileSync(extra, "x");
    await store.discard(["a"]);
    fs.rmSync(extra);
    fs.writeFileSync(fileOf(), read().replace("With a file", "Changed"));
    await store.discard(["a"]);

    expect(trashed()).toEqual([]);
    expect(read()).toContain("Changed");
  });
});
