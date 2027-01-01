import fs from "node:fs/promises";
import path from "node:path";
import { sleep } from "radashi";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { publisher } from "../rpc/publisher";
import { type ChatId } from "../schemas/chat-id";
import { type OpenedTab } from "../schemas/chat-state";
import { AbsolutePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { fillDisk } from "../test/helpers/full-disk";
import { tabsAnswering } from "../test/helpers/answer-tabs";
import { opensToAppend } from "../test/helpers/opens-to-append";
import { markChat } from "../test/helpers/chat-marks";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../test/helpers/chat-task";
import {
  deletingServices,
  stoppingWorkspace,
} from "../test/helpers/stopping-workspace";
import { withTempDir } from "../test/helpers/temp-dir";
import { usePlaces } from "../test/helpers/use-places";
import { readActions } from "./actions/read";
import { browserTargetOf } from "../types";
import { setChatState } from "./chat-record";
import { ChatWrites } from "./chat-writes";
import { listChildTasks } from "./chat/children";
import { grantFolder } from "./chat/grants";
import {
  chatStopped,
  deleteChat,
  putBackDeletedChat,
  takeDeletion,
} from "./delete-chat";
import { TypedError } from "./errors";
import { readPermissionSettings } from "./permissions/rules";
import { onChatDeletion } from "./record-changes";
import {
  chatIds,
  deletedChats,
  forgetChatFolders,
  recordsDir,
} from "./record-folders";
import { chatRecords } from "./records/chat-records";
import { logFileName } from "./records/file-names";
import { recordLine } from "./records/record";
import {
  DEVICE_B,
  header,
  messageRecord,
  userMessage,
} from "./records/test-records";
import { holdSavesForRoom, letSavesFail, waitsForRoom } from "./room-wait";
import { workDir } from "./work-dir";

const dir = withTempDir("delete-chat");
let session: StoreId.Session;
let chat: ChatId;

beforeEach(async () => {
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(dir.path, "chats")),
    workFoldersDir: AbsolutePathSchema.parse(path.join(dir.path, "work", "w")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
  forgetChatFolders();
  session = StoreId.newSessionId();
  chat = await chatFor(session);
  onTestFinished(() => {
    letSavesFail(session);
    vi.restoreAllMocks();
    forgetChatFolders();
  });
});

const marked = (workspace = stoppingWorkspace()) =>
  deleteChat({ id: chat, services: deletingServices({ workspace }) });

/** Deletes the chat, and answers once its work is stopped too. */
async function erase(workspace = stoppingWorkspace()) {
  const result = await marked(workspace);
  await chatStopped(chat);
  return result;
}

const where = () => ({ deleted: deletedChats(), listed: chatIds() });
const deleted = () => ({ deleted: [chat], listed: [] });
const listed = () => ({ deleted: [], listed: [chat] });

/** The person saying something in the chat here. */
const say = () =>
  ChatWrites.saveMessage(
    userMessage(session, StoreId.newMessageId(), new Date()),
    chat,
  );

/** A message the person typed on another computer coming in. */
const fromElsewhere = () =>
  fs.writeFile(
    path.join(recordsDir(chat), logFileName(session, DEVICE_B, 1)),
    recordLine(header(0, { chat, device: DEVICE_B, id: session })) +
      recordLine(
        messageRecord(
          1,
          userMessage(session, StoreId.newMessageId(), new Date()),
        ),
      ),
  );

/** What is said of the chat from now on. */
function said(): string[] {
  const kinds: string[] = [];
  onTestFinished(
    publisher.subscribe("record.changed", ({ id, kind }) => {
      if (id === chat) {
        kinds.push(kind);
      }
    }),
  );
  return kinds;
}

/** How many of this chat's records are of a type, in every file of it. */
async function written(t: string): Promise<number> {
  const folder = recordsDir(chat);
  const files = (await fs.readdir(folder)).filter((name) =>
    name.endsWith(".jsonl"),
  );
  const texts = await Promise.all(
    files.map((name) => fs.readFile(path.join(folder, name), "utf8")),
  );
  return texts.join("").split(`{"t":"${t}"`).length - 1;
}

describe("deleteChat", () => {
  it("takes the chat and its tasks out of the lists with all it has left in place, and a put back brings it in again as it was", async () => {
    const granted = AbsolutePathSchema.parse(path.join(dir.path, "Recipes"));
    await fs.mkdir(granted);
    await grantFolder({ chatId: chat, path: granted, source: "card" });
    const task = await chatTaskFor(chat, { title: "Weigh the plums" });
    const made = path.join(workDir(chat), "node_modules", "scale", "index.js");
    await fs.mkdir(path.dirname(made), { recursive: true });
    await fs.writeFile(made, "");
    const kinds = said();

    (await erase())._unsafeUnwrap();

    expect(where()).toEqual(deleted());
    expect(kinds).toEqual(["removed"]);
    await fs.access(made);
    expect((await readPermissionSettings()).chats[chat]?.grants).toHaveLength(
      1,
    );
    // What the person answered in it is still in History, under its title.
    expect(
      (await readActions({ personData: {}, since: 0 })).filter(
        ({ kind }) => kind === "permission",
      ),
    ).toMatchObject([{ id: chat, path: granted, title: expect.any(String) }]);

    (await putBackDeletedChat(chat))._unsafeUnwrap();

    expect(where()).toEqual(listed());
    expect(kinds).toEqual(["removed", "session"]);
    expect((await listChildTasks(chat)).map(({ id }) => id)).toEqual([task]);
  });

  it("is out of every list before its work has stopped, and takes no message meanwhile", async () => {
    let running = true;
    const sent: string[] = [];
    const kinds = said();
    (
      await marked(stoppingWorkspace({ running: () => running, sent }))
    )._unsafeUnwrap();

    expect(chatIds()).toEqual([]);
    expect(kinds).toEqual(["removed"]);
    expect(sent).toEqual(["prepareToTrashChat"]);
    // One already deleted is no trouble to a second window.
    expect((await marked()).isOk()).toBe(true);
    expect(await written("delete")).toBe(1);
    // A turn cut off writes how it ended, which keeps no chat, and neither
    // does a message the person had sent as they deleted it.
    await writtenIn(chat);
    (await say())._unsafeUnwrap();

    running = false;
    await chatStopped(chat);
    expect(where()).toEqual(deleted());
    expect(sent).toEqual(["prepareToTrashChat", "removeChatBeingTrashed"]);
  });

  it("closes every tab the chat's agents opened, one the person used too", async () => {
    const opened: OpenedTab[] = [
      { id: browserTargetOf(StoreId.newTabId()) },
      { id: browserTargetOf(StoreId.newTabId()), usedByPerson: true },
    ];
    await setChatState(recordsDir(chat), { openedTabs: opened });
    const closed: string[] = [];
    const tabs = tabsAnswering(({ action }) => {
      if (action.kind === "close") {
        closed.push(action.tabId);
      }
      return action.kind === "list" ? undefined : {};
    });

    (
      await deleteChat({
        id: chat,
        services: deletingServices({ tabHost: { tabs } }),
      })
    )._unsafeUnwrap();
    await chatStopped(chat);

    expect(closed).toEqual(opened.map(({ id }) => id));
  });

  it("takes a message of the person's that was on its way as they deleted the chat with it", async () => {
    const records = chatRecords();
    const write = records.deleted.bind(records);
    vi.spyOn(records, "deleted").mockImplementationOnce(async (...args) => {
      await write(...args);
      void say();
    });

    (await erase())._unsafeUnwrap();

    expect(where()).toEqual(deleted());
  });

  it("brings the chat back, its lists told, where a message came from another computer as it was stopped", async () => {
    let running = true;
    const kinds = said();
    const steps: string[] = [];
    onTestFinished(
      onChatDeletion(({ did }) => {
        steps.push(did);
      }),
    );
    (
      await marked(stoppingWorkspace({ running: () => running }))
    )._unsafeUnwrap();
    await fromElsewhere();
    running = false;
    await chatStopped(chat);

    expect(where()).toEqual(listed());
    expect(kinds).toEqual(["removed", "session"]);
    expect(steps).toEqual(["deleted", "back"]);
  });

  it("is undone while its work is still being stopped", async () => {
    let running = true;
    (
      await marked(stoppingWorkspace({ running: () => running }))
    )._unsafeUnwrap();
    (await putBackDeletedChat(chat))._unsafeUnwrap();
    expect(where()).toEqual(listed());
    running = false;
    await chatStopped(chat);
    expect(where()).toEqual(listed());
    expect((await say()).isOk()).toBe(true);
  });

  it("writes one delete for two asked for at once", async () => {
    const both = await Promise.all([erase(), erase()]);

    expect(both.every((each) => each.isOk())).toBe(true);
    expect(await written("delete")).toBe(1);
  });

  it("says so and leaves the chat listed where the delete could not be written", async () => {
    const kinds = said();
    vi.spyOn(chatRecords(), "deleted").mockRejectedValueOnce(
      new Error("No space left on device"),
    );

    const failure = (await erase())._unsafeUnwrapErr();

    expect(failure).toBeInstanceOf(TypedError.Storage);
    expect(failure.message).toBe("No space left on device");
    expect(where()).toEqual(listed());
    expect(kinds).not.toContain("removed");
    // And it can be deleted once there is room again.
    (await erase())._unsafeUnwrap();
    expect(where()).toEqual(deleted());
  });

  // The reply's own waits for room go on, so nothing it did is lost to a
  // delete the disk had no room for either.
  it("says so at once where a reply waits for room on a full disk, and leaves it waiting", async () => {
    holdSavesForRoom(session);
    const makeRoom = await fillDisk(dir.path);
    const reply = say();
    await vi.waitFor(() => {
      expect(waitsForRoom(session)).toBe(true);
    });

    const failure = (await erase())._unsafeUnwrapErr();

    expect(failure.message).toBe("no space left on device");
    expect(where()).toEqual(listed());
    expect(waitsForRoom(session)).toBe(true);

    makeRoom();
    letSavesFail(session);
    await reply;
    (await erase())._unsafeUnwrap();
    expect(where()).toEqual(deleted());
  });

  it("says so where the disk fills as the delete is written during a reply", async () => {
    holdSavesForRoom(session);
    const makeRoom = await fillDisk(dir.path);

    const failure = (await erase())._unsafeUnwrapErr();

    expect(failure.message).toBe("no space left on device");
    expect(where()).toEqual(listed());
    makeRoom();
    expect(await written("delete")).toBe(0);
  });

  it("goes by the chat's files where the delete is in them and only syncing it failed", async () => {
    const records = chatRecords();
    const write = records.deleted.bind(records);
    vi.spyOn(records, "deleted").mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error("Could not sync");
    });

    (await erase())._unsafeUnwrap();

    expect(where()).toEqual(deleted());
  });

  it("fails with the chat listed where a message from another computer came in that the delete had not read", async () => {
    const records = chatRecords();
    const write = records.deleted.bind(records);
    vi.spyOn(records, "deleted").mockImplementationOnce(async (...args) => {
      await write(...args);
      await fromElsewhere();
    });

    const failure = (await erase())._unsafeUnwrapErr();

    expect(failure).toBeInstanceOf(TypedError.Conflict);
    expect(where()).toEqual(listed());
  });

  it("leaves the chat to take nothing until it is put back", async () => {
    const messages = await written("message");
    (await erase())._unsafeUnwrap();

    expect((await say()).isErr()).toBe(true);
    expect(await written("message")).toBe(messages);

    (await putBackDeletedChat(chat))._unsafeUnwrap();
    expect((await say()).isOk()).toBe(true);
  });
});

describe("putBackDeletedChat", () => {
  it("says so and leaves the chat deleted where the put back could not be written", async () => {
    (await erase())._unsafeUnwrap();
    vi.spyOn(chatRecords(), "putBack").mockRejectedValueOnce(
      new Error("No space left on device"),
    );

    const failure = (await putBackDeletedChat(chat))._unsafeUnwrapErr();

    expect(failure.message).toBe("No space left on device");
    expect(where()).toEqual(deleted());
  });

  it("does nothing to a chat already back", async () => {
    (await erase())._unsafeUnwrap();
    const both = await Promise.all([
      putBackDeletedChat(chat),
      putBackDeletedChat(chat),
    ]);

    expect(both.every((each) => each.isOk())).toBe(true);
    expect(await written("putBack")).toBe(1);
  });
});

describe("takeDeletion", () => {
  it("stops nothing where a message still being written here, which the delete had not read, keeps the chat", async () => {
    const sent: string[] = [];
    await markChat(recordsDir(chat), "delete");
    // A disk slow to open the log, which a closed chat's next write does.
    await chatRecords().close(chat);
    const open = fs.open.bind(fs);
    const slow = vi
      .spyOn(fs, "open")
      .mockImplementation(async (file, flags, mode) => {
        if (opensToAppend(flags)) {
          await sleep(50);
        }
        return open(file, flags, mode);
      });
    onTestFinished(() => {
      slow.mockRestore();
    });
    const saying = ChatWrites.saveMessage(
      userMessage(session, StoreId.newMessageId(), new Date()),
      chat,
    );

    expect(
      await takeDeletion(
        chat,
        deletingServices({ workspace: stoppingWorkspace({ sent }) }),
      ),
    ).toBe(false);

    (await saying)._unsafeUnwrap();
    expect(sent).toEqual([]);
    expect(where()).toEqual(listed());
  });
});
