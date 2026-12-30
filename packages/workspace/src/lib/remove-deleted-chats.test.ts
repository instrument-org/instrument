import fs from "node:fs/promises";
import path from "node:path";
import ms from "ms";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { markChat, purgeChat, readWhole } from "../test/helpers/chat-marks";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../test/helpers/chat-task";
import { copierHere } from "../test/helpers/copier-here";
import { handOver } from "../test/helpers/hand-over";
import { deletingServices } from "../test/helpers/stopping-workspace";
import { withTempDir } from "../test/helpers/temp-dir";
import { usePlaces } from "../test/helpers/use-places";
import { closeHeldStores } from "./synced-store/held-stores";
import { grantFolder } from "./chat/grants";
import { chatStopped, deleteChat, takeDeletion } from "./delete-chat";
import {
  listInvalidChatFolders,
  trashInvalidChatFolder,
} from "./invalid-chat-folders";
import { installedRecordsCopier } from "./local-records/held-copies";
import { type PersonData } from "./person-data";
import { readPermissionSettings } from "./permissions/rules";
import { onChatDeletion } from "./record-changes";
import {
  chatIds,
  chatIdTaken,
  deletedChats,
  forgetChatFolders,
  loadChatIndex,
  readPurgesAgain,
  recordsDir,
} from "./record-folders";
import { chatRecords } from "./records/chat-records";
import { recordLine } from "./records/record";
import { logFileName } from "./records/file-names";
import {
  DEVICE_B,
  header,
  messageRecord,
  userMessage,
} from "./records/test-records";
import {
  offerAgain,
  removalsTried,
  removeForGood,
  startRemovals,
  stopRemovals,
} from "./remove-deleted-chats";
import { installReporter } from "./reporter";
import { isUndoOffered, offerUndo } from "./undo-offers";
import { updateSessionTitle } from "./update-session-title";
import { workDir } from "./work-dir";
import { closeWorkspaceDb } from "./workspace-db";
import { findMessages, indexMessages } from "./workspace-index";
import { type WorkspaceServices } from "./workspace-services";

const dir = withTempDir("remove-deleted-chats");
/** The chats as this computer has them, and as the workspace folder does. */
const CHATS = path.join("machine", "records", "chats");
const FOLDER = path.join(".instrument", "chats");
const inDir = (...names: string[]) => path.join(dir.path, ...names);

let session: StoreId.Session;
let chat: ChatId;
/** What the Trash was given, from the test's folder. */
let trashed: string[];
/** What was reported, by its words. */
let reported: string[];
let endCopier: () => void;
let services: WorkspaceServices;
/** Hears of each chat removed, as the app does. */
let onChatRemoved: NonNullable<PersonData["onChatRemoved"]>;

beforeEach(async () => {
  trashed = [];
  reported = [];
  onTestFinished(
    installReporter((error) => {
      reported.push(error instanceof Error ? error.message : String(error));
    }),
  );
  onChatRemoved = () => Promise.resolve();
  services = deletingServices({
    personData: { onChatRemoved: (id) => onChatRemoved(id) },
    trash: {
      move: async (item) => {
        trashed.push(path.relative(dir.path, item));
        await fs.rm(item, { recursive: true });
        return null;
      },
      putBack: () => Promise.reject(new Error("Nothing here can be put back")),
    },
  });
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(inDir(CHATS)),
    deviceId: chatRecords().device,
    rootDir: WorkspaceDirSchema.parse(dir.path),
    workFoldersDir: AbsolutePathSchema.parse(inDir("work", "w")),
    workspaceDbFile: AbsolutePathSchema.parse(inDir("machine", "workspace.db")),
    workspaceMachineDir: AbsolutePathSchema.parse(inDir("machine")),
  });
  forgetChatFolders();
  endCopier = copierHere();
  session = StoreId.newSessionId();
  chat = await chatFor(session);
  await inFolder(chat);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  stopRemovals();
  endCopier();
  await closeHeldStores();
  closeWorkspaceDb();
  forgetChatFolders();
});

/**
 * Passes at once over the waits a held file is tried again after, and keeps
 * in what it answers what is to be done seconds later still.
 */
function withoutWaits(): (() => void)[] {
  const later: (() => void)[] = [];
  const wait = globalThis.setTimeout;
  const quick = (act: () => void, delay?: number) => {
    if (delay === ms("5 seconds")) {
      later.push(act);
      return wait(() => undefined, 0);
    }
    return wait(act, delay === 500 || delay === 1500 ? 0 : delay);
  };
  // `as`: one plain function in place of its overloads.
  vi.spyOn(globalThis, "setTimeout").mockImplementation(quick as never);
  return later;
}

/** Has the workspace folder have what this computer does of a chat. */
async function inFolder(id: ChatId) {
  await installedRecordsCopier()?.settled();
  expect((await fs.readdir(inDir(FOLDER, id))).length).toBeGreaterThan(0);
}

/** Deletes the chat here, its work stopped. */
async function deleted(id = chat) {
  (await deleteChat({ id, services }))._unsafeUnwrap();
  await chatStopped(id);
}

/** Has a message the person typed on another computer come into the local copy. */
async function typedElsewhere() {
  await fs.writeFile(
    path.join(recordsDir(chat), logFileName(session, DEVICE_B, 1)),
    recordLine(header(0, { chat, device: DEVICE_B, id: session })) +
      recordLine(
        messageRecord(
          1,
          userMessage(session, StoreId.newMessageId(), new Date()),
        ),
      ),
  );
}

/** Has a program hold a file of the chat's records open, as on Windows, until restored. */
function heldOpen() {
  const rename = fs.rename.bind(fs);
  return vi
    .spyOn(fs, "rename")
    .mockImplementation((from, to) =>
      String(from).endsWith(chat)
        ? Promise.reject(new Error("EBUSY"))
        : rename(from, to),
    );
}

/** Tries every removal owed. */
async function removals(id = chat) {
  removeForGood(id, services);
  await removalsTried();
}

/** Ends the app where it stands, and starts it again. */
async function relaunch() {
  stopRemovals();
  endCopier();
  await closeHeldStores();
  closeWorkspaceDb();
  forgetChatFolders();
  endCopier = copierHere();
  await loadChatIndex();
  await startRemovals(services);
  await removalsTried();
}

async function madeInWorkFolder(id = chat) {
  await fs.mkdir(path.join(workDir(id), "node_modules", "scale"), {
    recursive: true,
  });
  await fs.writeFile(path.join(workDir(id), "node_modules", "scale", "a"), "");
  await fs.writeFile(path.join(workDir(id), "prices.csv"), "made");
}

/** Every file and folder a path names is under the test's folder, but for what a purge and its store are in. */
async function leftOf(id: ChatId): Promise<string[]> {
  const all = await fs.readdir(dir.path, { recursive: true });
  return all.filter((name) => name.includes(id));
}

const purged = async () => {
  const devices = await fs
    .readdir(dir.path, { recursive: true })
    .then((names) =>
      names.filter((name) => /^\.instrument.*purged\.jsonl$/.test(name)),
    );
  const texts = await Promise.all(
    devices.map((name) => fs.readFile(inDir(name), "utf8")),
  );
  return texts.join("").split('"read"').length - 1;
};

describe("a chat deleted here", () => {
  it("leaves nothing but its entry, and touches no other chat's anything", async () => {
    await chatTaskFor(chat, { title: "Weigh the plums" });
    await madeInWorkFolder();
    const other = await chatFor(undefined, ChatIdSchema.parse("2026-12-01-o"));
    await madeInWorkFolder(other);
    const granted = AbsolutePathSchema.parse(inDir("Recipes"));
    for (const id of [chat, other]) {
      await grantFolder({ chatId: id, path: granted, source: "card" });
    }
    // The person's, though the chat made it.
    const jam = inDir("Recipes", "jam.pdf");
    await fs.mkdir(granted);
    await fs.writeFile(jam, "made");
    await handOver(chat, [jam], { made: [jam] });
    const steps: string[] = [];
    onTestFinished(
      onChatDeletion((step) => {
        steps.push(step.did);
      }),
    );
    const wanted: ChatId[] = [];
    onChatRemoved = (id) => {
      wanted.push(id);
      return Promise.resolve();
    };

    await deleted();
    expect(await leftOf(chat)).not.toEqual([]);
    await removals();

    expect(await leftOf(chat)).toEqual([]);
    expect(trashed).toEqual([]);
    await fs.access(jam);
    expect(await purged()).toBe(1);
    expect(Object.keys((await readPermissionSettings()).chats)).toEqual([
      other,
    ]);
    expect({ deleted: deletedChats(), listed: chatIds() }).toEqual({
      deleted: [],
      listed: [other],
    });
    expect(steps).toEqual(["deleted", "removed"]);
    expect(wanted).toEqual([chat]);
    // Its name is never given to another chat, which its entry would delete.
    expect(chatIdTaken(chat)).toBe(true);
    expect(reported).toEqual([]);
    await fs.access(path.join(workDir(other), "node_modules", "scale", "a"));
  });

  it("leaves none of its words where a search finds them, nor in the database's files", async () => {
    const other = await chatFor(undefined, ChatIdSchema.parse("2026-12-01-o"));
    const said = (word: string) =>
      Array.from({ length: 30 }, (_, at) => ({
        at,
        id: `${word}${at.toString()}`,
        markdown: `${word} number ${at.toString()}`,
      }));
    indexMessages(other, said("plums"));
    indexMessages(chat, said("zanzibarquux"));
    indexMessages(other, [...said("plums"), ...said("pears")]);

    await deleted();
    await removals();

    const chats = { chatIds: new Set([chat, other]), limit: 5 };
    expect(findMessages("zanzibarquux", chats)).toEqual([]);
    expect(findMessages("pears", chats)).toHaveLength(1);
    const kept = (await fs.readdir(inDir("machine"))).filter((name) =>
      name.startsWith("workspace.db"),
    );
    const bytes = await Promise.all(
      kept.map((name) => fs.readFile(inDir("machine", name), "latin1")),
    );
    // An index of words keeps only the end of one that starts as the last does.
    expect(bytes.join("")).toContain("plums");
    expect(bytes.join("")).not.toContain("zibarquux");
  });

  it("is gone after a launch, wherever the app ended on the way", async () => {
    withoutWaits();
    const ends = { after: Number.POSITIVE_INFINITY, done: 0 };
    const real = { ...fs };
    const step = () => {
      ends.done += 1;
      if (ends.done > ends.after) {
        throw new Error("The app ended");
      }
    };
    for (const name of ["appendFile", "mkdir", "rename", "rm"] as const) {
      vi.spyOn(fs, name).mockImplementation(async (...args: unknown[]) => {
        step();
        return Reflect.apply(real[name], fs, args) as never;
      });
    }
    let points = 0;
    for (let after = 0; ; after += 1) {
      ends.after = Number.POSITIVE_INFINITY;
      const id = await chatFor(
        undefined,
        ChatIdSchema.parse(`2026-12-02-n${String(after)}`),
      );
      await madeInWorkFolder(id);
      await deleted(id);
      await inFolder(id);

      Object.assign(ends, { after, done: 0 });
      await removals(id);
      const isWhole = ends.done <= after;
      ends.after = Number.POSITIVE_INFINITY;
      await relaunch();

      expect({ after, left: await leftOf(id) }).toEqual({ after, left: [] });
      expect(chatIds()).toEqual([chat]);
      if (isWhole) {
        break;
      }
      points += 1;
    }

    // One for each thing a removal writes or takes away.
    expect(points).toBeGreaterThan(5);
    // One launch for each, many on a busy computer.
  }, 30_000);

  it("goes a few seconds later where a program held one of its files open, with nothing said but a report", async () => {
    await deleted();
    const held = heldOpen();
    const later = withoutWaits();
    await removals();
    // In no list, and no chat to anything, while it waits.
    expect({ deleted: deletedChats(), listed: chatIds() }).toEqual({
      deleted: [],
      listed: [],
    });
    expect(await listInvalidChatFolders(services.workspace)).toEqual([]);
    expect(await leftOf(chat)).not.toEqual([]);

    held.mockRestore();
    for (const act of later.splice(0)) {
      act();
    }
    await removalsTried();

    expect(await leftOf(chat)).toEqual([]);
    expect(reported).toEqual(["A deleted chat could not be removed yet"]);
  });

  it("is reported once however often it is tried while a file is held open", async () => {
    await deleted();
    const held = heldOpen();
    withoutWaits();
    // Every wait there is, then as a sweep starts it over.
    for (let tried = 0; tried < 6; tried += 1) {
      await removals();
    }
    expect(await leftOf(chat)).not.toEqual([]);
    expect(reported).toEqual(["A deleted chat could not be removed yet"]);

    held.mockRestore();
    await removals();
    expect(await leftOf(chat)).toEqual([]);
  });

  it("goes without its work folder where a file in that is held open, which goes once it is let go", async () => {
    await madeInWorkFolder();
    await deleted();
    const work = inDir("work", "w", chat);
    const rm = fs.rm.bind(fs);
    const held = vi
      .spyOn(fs, "rm")
      .mockImplementation((item, options) =>
        item === work ? Promise.reject(new Error("EBUSY")) : rm(item, options),
      );
    withoutWaits();

    await removals();

    expect(await fs.readdir(inDir(CHATS))).toEqual([]);
    await fs.access(path.join(work, "prices.csv"));
    held.mockRestore();
    await relaunch();
    expect(await leftOf(chat)).toEqual([]);
    expect(reported).toEqual(["A removed chat's work folder would not go yet"]);
  });

  it("takes away what leads to it once that can be, where the app had not read it yet", async () => {
    const wanted: ChatId[] = [];
    onChatRemoved = () => Promise.reject(new Error("Not read yet"));
    await deleted();
    await removals();
    onChatRemoved = (id) => {
      wanted.push(id);
      return Promise.resolve();
    };

    await relaunch();

    expect(wanted).toEqual([chat]);
    expect(await leftOf(chat)).toEqual([]);
  });

  it("goes where what was copied of it was forgotten with workspace.db", async () => {
    await deleted();
    await inFolder(chat);
    endCopier();
    closeWorkspaceDb();
    for (const suffix of ["", "-wal", "-shm"]) {
      await fs.rm(inDir("machine", `workspace.db${suffix}`), { force: true });
    }

    await relaunch();

    expect(await leftOf(chat)).toEqual([]);
  });

  it("leaves what a link in its work folder's place leads to", async () => {
    const elsewhere = inDir("Projects", "site");
    await fs.mkdir(path.join(elsewhere, "node_modules"), { recursive: true });
    await fs.mkdir(path.dirname(workDir(chat)), { recursive: true });
    await fs.symlink(elsewhere, workDir(chat));
    await deleted();

    await removals();

    expect(trashed).toEqual([]);
    expect(await fs.readdir(elsewhere)).toEqual(["node_modules"]);
  });

  it("stays gone where something still writes to it", async () => {
    await deleted();
    removeForGood(chat, services);
    const late = [
      writtenIn(chat).then(
        () => "wrote",
        () => "refused",
      ),
      updateSessionTitle({
        chatId: chat,
        sessionId: session,
        title: "Which dishwasher",
      }).then(
        () => "wrote",
        () => "refused",
      ),
    ];
    await removalsTried();
    await Promise.all(late);
    await writtenIn(chat).catch(() => undefined);

    expect(await leftOf(chat)).toEqual([]);
  });

  it("is not touched while its Undo is on screen", async () => {
    await deleted();
    offerUndo([chat], () => undefined);

    await removals();
    await startRemovals(services);
    await removalsTried();

    expect(deletedChats()).toEqual([chat]);
    expect(await fs.readdir(inDir(CHATS))).toEqual([chat]);
  });

  it("is kept by a run that follows another while a window still shows its Undo, and goes after a while where none does", async () => {
    vi.spyOn(chatRecords(), "launchedAt", "get").mockReturnValue(new Date(0));
    const unshown = await chatFor(
      undefined,
      ChatIdSchema.parse("2026-12-01-o"),
    );
    await inFolder(unshown);
    await deleted();
    await deleted(unshown);
    vi.useFakeTimers({ toFake: ["clearTimeout", "setTimeout"] });

    await relaunch();
    offerAgain("shown", [chat], services);
    expect(deletedChats().toSorted()).toEqual([unshown, chat].toSorted());

    await vi.advanceTimersByTimeAsync(31_000);
    vi.useRealTimers();
    await vi.waitFor(async () => {
      expect(await leftOf(unshown)).toEqual([]);
    });
    expect(deletedChats()).toEqual([chat]);
    expect(isUndoOffered(chat)).toBe(true);
  });

  it("goes at once at a launch, deleted before it", async () => {
    await deleted();
    vi.spyOn(chatRecords(), "launchedAt", "get").mockReturnValue(
      new Date(Date.now() + 1),
    );

    await relaunch();

    expect(await leftOf(chat)).toEqual([]);
  });

  it("is a chat again where a message typed on another computer came in before it went", async () => {
    await deleted();
    await typedElsewhere();

    await removals();

    expect({ deleted: deletedChats(), listed: chatIds() }).toEqual({
      deleted: [],
      listed: [chat],
    });
    expect(await purged()).toBe(0);
  });

  it("is a chat again where one came in once this computer had said it was going", async () => {
    await deleted();
    const mkdir = fs.mkdir.bind(fs);
    const noted = vi.spyOn(fs, "mkdir");
    noted.mockImplementation(async (made, options) => {
      if (made === inDir("machine", "records", "removing", chat)) {
        noted.mockRestore();
        await typedElsewhere();
      }
      return mkdir(made, options);
    });

    await removals();

    expect(chatIds()).toEqual([chat]);
    expect(await fs.readdir(inDir(CHATS, chat))).toContain(
      logFileName(session, DEVICE_B, 1),
    );
  });
});

describe("a chat an older build took out of the workspace folder", () => {
  /** Has the copier find the folder without the chat, as another computer's Trash leaves it. */
  async function takenOut() {
    await fs.rm(inDir(FOLDER, chat), { recursive: true });
    await installedRecordsCopier()?.lookAt(chat);
    await vi.waitFor(async () => {
      expect(await fs.readdir(inDir("machine", "records", "removed"))).toEqual([
        chat,
      ]);
    });
    forgetChatFolders();
    await loadChatIndex();
  }

  it("goes for good where it was deleted here too, with its work folder", async () => {
    await madeInWorkFolder();
    await markChat(recordsDir(chat), "delete", {
      device: chatRecords().device,
    });
    await installedRecordsCopier()?.settled();
    await takenOut();
    expect(deletedChats()).toEqual([]);

    await startRemovals(services);
    await removalsTried();

    expect(await leftOf(chat)).toEqual([]);
    expect(await purged()).toBe(1);
  });

  it("is only set aside where it has a message its delete had not read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await markChat(recordsDir(chat), "delete", {
      device: chatRecords().device,
    });
    await typedElsewhere();
    await installedRecordsCopier()?.settled();
    await takenOut();

    // Long enough that a chat deleted elsewhere would go.
    await relaunch();
    vi.setSystemTime(Date.now() + ms("25 hours"));
    await relaunch();

    expect(await leftOf(chat)).not.toEqual([]);
    expect(await purged()).toBe(0);
  });

  it("goes for good a month later, with its work folder and no entry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await madeInWorkFolder();
    await takenOut();
    // Another chat, so this was not most of them.
    await inFolder(await chatFor(StoreId.newSessionId()));

    vi.setSystemTime(Date.now() + ms("29 days"));
    await relaunch();
    expect(await leftOf(chat)).not.toEqual([]);

    vi.setSystemTime(Date.now() + ms("2 days"));
    await relaunch();
    expect(await leftOf(chat)).toEqual([]);
    expect(await purged()).toBe(0);
  });

  it("stays past a month while the workspace folder is missing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await takenOut();
    await inFolder(await chatFor(StoreId.newSessionId()));
    await fs.rm(inDir(".instrument"), { recursive: true });

    vi.setSystemTime(Date.now() + ms("31 days"));
    await startRemovals(services);
    await removalsTried();

    expect(await fs.readdir(inDir("machine", "records", "removed"))).toEqual([
      chat,
    ]);
  });

  it("stays past a month where more chats went with it than are left", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await takenOut();

    vi.setSystemTime(Date.now() + ms("31 days"));
    await relaunch();

    expect(await leftOf(chat)).not.toEqual([]);
  });
});

describe("a chat deleted on another computer", () => {
  it("goes a day after this one first saw it, across launches, where that one never comes back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await markChat(recordsDir(chat), "delete");
    expect(await takeDeletion(chat, services)).toBe(true);
    await chatStopped(chat);

    await relaunch();
    vi.setSystemTime(Date.now() + ms("23 hours"));
    await relaunch();
    expect(deletedChats()).toEqual([chat]);

    vi.setSystemTime(Date.now() + ms("2 hours"));
    await relaunch();
    expect(await leftOf(chat)).toEqual([]);
    expect(await purged()).toBe(1);
  });

  it("goes with its work folder as soon as that computer's entry says it is removed", async () => {
    await madeInWorkFolder();
    const { read } = await readWhole(recordsDir(chat));
    await purgeChat(inDir(".instrument", "devices"), chat, read);
    // A copier looks at the whole workspace folder as it starts.
    endCopier();
    endCopier = copierHere();
    await installedRecordsCopier()?.settled();
    await readPurgesAgain();
    expect(await takeDeletion(chat, services)).toBe(true);

    await removals();

    expect(await leftOf(chat)).toEqual([]);
    expect(trashed).toEqual([]);
    // That one's entry says all this computer's own would.
    expect(await purged()).toBe(1);
  });
});

describe("a chat that cannot be read", () => {
  it("goes to the Trash with its work folder, with no entry, and is in no list while it waits to", async () => {
    const name = "2026-12-03-torn";
    await fs.mkdir(inDir(CHATS, name), { recursive: true });
    await fs.writeFile(inDir(CHATS, name, "notes.txt"), "kept");
    await fs.mkdir(inDir("work", "w", name), { recursive: true });
    await fs.writeFile(inDir("work", "w", name, "out.txt"), "made");
    expect(await listInvalidChatFolders(services.workspace)).toMatchObject([
      { name },
    ]);

    (
      await trashInvalidChatFolder(services.workspace, name, services)
    )._unsafeUnwrap();

    expect(trashed).toEqual([
      path.join(CHATS, name),
      path.join("work", "w", name),
    ]);
    expect(await listInvalidChatFolders(services.workspace)).toEqual([]);
    expect(await purged()).toBe(0);
  });

  it("goes to the Trash with what only the workspace folder has of it", async () => {
    const name = "2026-10-20-refused";
    const files = {
      "attachments/plan.png": "a picture",
      "chat.db": "the conversation",
    };
    for (const [file, contents] of Object.entries(files)) {
      await fs.mkdir(path.dirname(inDir(FOLDER, name, file)), {
        recursive: true,
      });
      await fs.writeFile(inDir(FOLDER, name, file), contents);
    }
    await installedRecordsCopier()?.lookAt(name);
    expect(await listInvalidChatFolders(services.workspace)).toMatchObject([
      { name },
    ]);
    const inTrash: Record<string, string> = {};
    services.trash.move = async (item) => {
      for (const file of Object.keys(files)) {
        inTrash[file] = await fs.readFile(path.join(item, file), "utf8");
      }
      await fs.rm(item, { recursive: true });
      return null;
    };

    (
      await trashInvalidChatFolder(services.workspace, name, services)
    )._unsafeUnwrap();

    expect(inTrash).toEqual(files);
    await expect(fs.stat(inDir(FOLDER, name))).rejects.toThrow("ENOENT");
  });
});
