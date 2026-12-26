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
import { fakeWorkspaceRef } from "../test/helpers/fake-workspace-ref";
import { handOver } from "../test/helpers/hand-over";
import { withTempDir } from "../test/helpers/temp-dir";
import { closeHeldStores } from "./synced-store/held-stores";
import { grantFolder } from "./chat/grants";
import {
  chatStopped,
  deleteChat,
  putBackDeletedChat,
  takeDeletion,
} from "./delete-chat";
import { type FilesChoice } from "./kept-files";
import { madeFilesOf } from "./made-files";
import {
  listInvalidChatFolders,
  trashInvalidChatFolder,
} from "./invalid-chat-folders";
import { installedRecordsCopier } from "./local-records/held-copies";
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
  removalsTried,
  removeForGood,
  startRemovals,
  stopRemovals,
} from "./remove-deleted-chats";
import { offerUndo } from "./undo-offers";
import { updateSessionTitle } from "./update-session-title";
import { workDir } from "./work-dir";
import { setWorkspaceActorRef } from "./workspace-actor-ref";
import { closeWorkspaceDb } from "./workspace-db";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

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

beforeEach(async () => {
  trashed = [];
  reported = [];
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    captureException: (error) => {
      reported.push(error instanceof Error ? error.message : String(error));
    },
    chatsDir: AbsolutePathSchema.parse(inDir(CHATS)),
    deviceId: chatRecords().device,
    rootDir: WorkspaceDirSchema.parse(dir.path),
    trashItem: async (item) => {
      trashed.push(path.relative(dir.path, item));
      await fs.rm(item, { recursive: true });
    },
    workFoldersDir: AbsolutePathSchema.parse(inDir("work", "w")),
    workspaceDbFile: AbsolutePathSchema.parse(inDir("machine", "workspace.db")),
    workspaceMachineDir: AbsolutePathSchema.parse(inDir("machine")),
  });
  setWorkspaceActorRef(fakeWorkspaceRef());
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

/** Deletes the chat here, its work stopped, with `choice` made for the files it is found to have. */
async function deleted(id = chat, choice?: FilesChoice["choice"]) {
  (
    await deleteChat({
      files: choice && { choice, files: await madeFilesOf([id]) },
      id,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: fakeWorkspaceRef(),
    })
  )._unsafeUnwrap();
  await chatStopped(id);
}

/** Tries every removal owed. */
async function removals(id = chat) {
  removeForGood(id);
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
  await startRemovals();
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
    const steps: string[] = [];
    onTestFinished(
      onChatDeletion((step) => {
        steps.push(step.did);
      }),
    );
    const wanted: ChatId[] = [];
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      onChatRemoved: (id) => {
        wanted.push(id);
      },
    });

    await deleted();
    expect(await leftOf(chat)).not.toEqual([]);
    await removals();

    expect(await leftOf(chat)).toEqual([]);
    expect(trashed).toEqual([]);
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
    const { trashItem } = getWorkspaceConfig();
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: async (item) => {
        step();
        await trashItem(item);
      },
    });

    let points = 0;
    for (let after = 0; ; after += 1) {
      ends.after = Number.POSITIVE_INFINITY;
      const id = await chatFor(
        undefined,
        ChatIdSchema.parse(`2026-12-02-n${String(after)}`),
      );
      await madeInWorkFolder(id);
      await handOver(id, ["prices.csv"]);
      await deleted(id, "trash");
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
    expect([...new Set(trashed)].toSorted()).toEqual(
      Array.from({ length: points + 1 }, (_, n) =>
        path.join("work", "w", `2026-12-02-n${String(n)}`, "prices.csv"),
      ).toSorted(),
    );
  });

  it("goes a few seconds later where a program held one of its files open, with nothing said but a report", async () => {
    await deleted();
    const rename = fs.rename.bind(fs);
    const held = vi
      .spyOn(fs, "rename")
      .mockImplementation((from, to) =>
        String(from).endsWith(chat)
          ? Promise.reject(new Error("EBUSY"))
          : rename(from, to),
      );
    const later = withoutWaits();
    await removals();
    // In no list, and no chat to anything, while it waits.
    expect({ deleted: deletedChats(), listed: chatIds() }).toEqual({
      deleted: [],
      listed: [],
    });
    expect(await listInvalidChatFolders()).toEqual([]);
    expect(await leftOf(chat)).not.toEqual([]);

    held.mockRestore();
    for (const act of later.splice(0)) {
      act();
    }
    await removalsTried();

    expect(await leftOf(chat)).toEqual([]);
    expect(reported).toEqual(["A deleted chat could not be removed yet"]);
  });

  it("goes without a file the Trash will not take, which goes with the work folder once it will", async () => {
    await madeInWorkFolder();
    await handOver(chat, ["prices.csv"]);
    await inFolder(chat);
    await deleted(chat, "trash");
    const { trashItem } = getWorkspaceConfig();
    const refusal = { stands: true };
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: (item) =>
        refusal.stands
          ? Promise.reject(new Error("A file in it is open"))
          : trashItem(item),
    });

    await removals();

    expect(await fs.readdir(inDir(CHATS))).toEqual([]);
    await fs.access(inDir("work", "w", chat, "prices.csv"));
    refusal.stands = false;
    await relaunch();
    expect(await leftOf(chat)).toEqual([]);
    expect(trashed).toEqual([path.join("work", "w", chat, "prices.csv")]);
  }, 10_000);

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
    removeForGood(chat);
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
    await startRemovals();
    await removalsTried();

    expect(deletedChats()).toEqual([chat]);
    expect(await fs.readdir(inDir(CHATS))).toEqual([chat]);
  });

  it("is a chat again where a message typed on another computer came in before it went", async () => {
    await deleted();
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

    await removals();

    expect({ deleted: deletedChats(), listed: chatIds() }).toEqual({
      deleted: [],
      listed: [chat],
    });
    expect(await purged()).toBe(0);
  });
});

describe("a chat deleted on another computer", () => {
  it("goes a day after this one first saw it, across launches, where that one never comes back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await markChat(recordsDir(chat), "delete");
    expect(await takeDeletion(chat)).toBe(true);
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

  it("goes with its work folder as soon as that computer's entry says it is removed, what a reply handed over from there to the Trash", async () => {
    await madeInWorkFolder();
    await handOver(chat, ["prices.csv"]);
    await inFolder(chat);
    const { read } = await readWhole(recordsDir(chat));
    await purgeChat(inDir(".instrument", "devices"), chat, read);
    // A copier looks at the whole workspace folder as it starts.
    endCopier();
    endCopier = copierHere();
    await installedRecordsCopier()?.settled();
    await readPurgesAgain();
    expect(await takeDeletion(chat)).toBe(true);

    await removals();

    expect(await leftOf(chat)).toEqual([]);
    expect(trashed).toEqual([path.join("work", "w", chat, "prices.csv")]);
    // That one's entry says all this computer's own would.
    expect(await purged()).toBe(1);
  });
});

describe("the files a deleted chat made", () => {
  const inRecipes = (name: string) => inDir("Recipes", name);
  /** The chat hands over two files made in the person's folder and one only in its work folder. */
  async function handedOver() {
    await fs.mkdir(inRecipes(""), { recursive: true });
    for (const name of ["jam.pdf", "plums.pdf"]) {
      await fs.writeFile(inRecipes(name), "made");
    }
    await madeInWorkFolder();
    const made = [inRecipes("jam.pdf"), inRecipes("plums.pdf")];
    await handOver(chat, [...made, "prices.csv"], { made });
    await inFolder(chat);
  }

  it("go to the Trash with it where the person chose that, but for one changed since", async () => {
    await handedOver();
    await deleted(chat, "trash");
    expect(trashed).toEqual([]);
    await fs.writeFile(inRecipes("plums.pdf"), "a longer one now");

    // The choice outlives the app that was asked.
    await relaunch();

    expect(trashed.toSorted()).toEqual([
      path.join("Recipes", "jam.pdf"),
      path.join("work", "w", chat, "prices.csv"),
    ]);
    expect(await fs.readdir(inRecipes(""))).toEqual(["plums.pdf"]);
    expect(await leftOf(chat)).toEqual([]);
  });

  it("stay where the person kept them, the work folder's in Downloads under a free name", async () => {
    const downloads = inDir("Downloads");
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      downloadsDir: AbsolutePathSchema.parse(downloads),
    });
    await fs.mkdir(downloads);
    await fs.writeFile(path.join(downloads, "prices.csv"), "last year's");
    await handedOver();

    await deleted(chat, "keep");
    await removals();

    expect(trashed).toEqual([]);
    expect(await fs.readdir(inRecipes(""))).toEqual(["jam.pdf", "plums.pdf"]);
    expect(await fs.readFile(path.join(downloads, "prices.csv"), "utf8")).toBe(
      "last year's",
    );
    expect(
      await fs.readFile(path.join(downloads, "prices-2.csv"), "utf8"),
    ).toBe("made");
    expect(await leftOf(chat)).toEqual([]);
  });

  it("are asked about anew once the chat is back", async () => {
    await handedOver();
    await deleted(chat, "trash");
    (await putBackDeletedChat(chat))._unsafeUnwrap();
    await deleted();

    await removals();

    // Only what goes with the work folder, which nobody was asked about.
    expect(trashed).toEqual([path.join("work", "w", chat, "prices.csv")]);
  });
});

describe("a chat that cannot be read", () => {
  it("goes to the Trash with its work folder, with no entry, and is in no list while it waits to", async () => {
    const name = "2026-12-03-torn";
    await fs.mkdir(inDir(CHATS, name), { recursive: true });
    await fs.writeFile(inDir(CHATS, name, "notes.txt"), "kept");
    await fs.mkdir(inDir("work", "w", name), { recursive: true });
    await fs.writeFile(inDir("work", "w", name, "out.txt"), "made");
    expect(await listInvalidChatFolders()).toMatchObject([{ name }]);

    (await trashInvalidChatFolder(name))._unsafeUnwrap();

    expect(trashed).toEqual([
      path.join(CHATS, name),
      path.join("work", "w", name),
    ]);
    expect(await listInvalidChatFolders()).toEqual([]);
    expect(await purged()).toBe(0);
  });
});
