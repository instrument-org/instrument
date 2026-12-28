import fs from "node:fs/promises";
import os from "node:os";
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

import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { type OpenedTab } from "../schemas/chat-state";
import { StoreId } from "../schemas/store-id";
import { browserTargetOf } from "../types";
import { tabsAnswering } from "../test/helpers/answer-tabs";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../test/helpers/chat-task";
import { grantFolder } from "./chat/grants";
import { ChatReads } from "./chat-reads";
import { setChatState } from "./chat-record";
import { setDenied } from "./permissions/denials";
import { readPermissionSettings } from "./permissions/rules";
import { forgetChatFolders, resolveChat, chatDir } from "./record-folders";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";
import { putBackChat, trashChat } from "./trash-chat";
import { type RecordChanged } from "./record-changes";
import { publisher } from "../rpc/publisher";
import { listChildTasks } from "./chat/children";
import { updateSessionTitle } from "./update-session-title";
import { workDir } from "./work-dir";
import { type WorkspaceTrash } from "./workspace-trash";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { installReporter } from "./reporter";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { STUB_TRASH } from "../test/helpers/stub-trash";
import { usePlaces } from "../test/helpers/use-places";

let rootDir: string;
let trash: WorkspaceTrash;
let trashed: string[];

/**
 * A workspace with no session running unless `running` says one is
 * still active, which notes each call it gets in `sent`.
 */
function fakeWorkspace({
  running = () => false,
  sent = [],
  trashing = [],
}: { running?: () => boolean; sent?: string[]; trashing?: ChatId[] } = {}) {
  const session = {
    getSnapshot: () => ({ status: running() ? "active" : "done" }),
  };
  return recordingWorkspace({
    onCall: ({ type }) => sent.push(type),
    state: {
      chatsBeingTrashed: trashing,
      sessionRefsByChatId: { get: () => [session] },
    },
  });
}

const workspace = fakeWorkspace();
const browser = createStubBrowserConfig();

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "trash-chat-"));
  trashed = [];
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    legacyTasksDir: WorkspaceDirSchema.parse(path.join(rootDir, "tasks")),
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(rootDir, "machine", "work"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(rootDir, "machine"),
    ),
  });
  // A test that puts a chat back has a Trash of its own.
  trash = {
    ...STUB_TRASH,
    move: async (item) => {
      trashed.push(path.relative(rootDir, item));
      await fs.rm(item, { force: true, recursive: true });
      return null;
    },
  };
  await fs.mkdir(path.join(rootDir, "template"));
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

describe("trashChat", () => {
  it("leaves nowhere for a title still being made to land", async () => {
    const sessionId = StoreId.newSessionId();
    const chat = await chatFor(sessionId);
    const folder = chatDir(chat);

    await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });
    // The title its first message was being named with, arriving late.
    const titled = await updateSessionTitle({
      chatId: chat,
      sessionId,
      title: "Which dishwasher",
    });

    expect(titled).toBe(false);
    await expect(fs.access(folder)).rejects.toThrow();
    expect(resolveChat(chat)).toBeUndefined();
  });

  it("trashes the chat's record folder once, with the tasks in its store", async () => {
    const chat = await chatFor();
    await chatTaskFor(chat, { title: "First task" });
    await chatTaskFor(chat, { title: "Second task" });
    const otherChat = await chatFor(
      undefined,
      ChatIdSchema.parse("2026-09-24-other"),
    );
    const other = await chatTaskFor(otherChat);

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    expect(result.isOk()).toBe(true);
    // Its agent never ran a command, so it has no work folder to trash.
    expect(trashed).toEqual([path.join("chats", chat)]);
    expect(resolveChat(chat)).toBeUndefined();
    await expect(fs.access(chatDir(otherChat))).resolves.toBeUndefined();
    expect(
      (await ChatReads.session({ chatId: otherChat, sessionId: other })).isOk(),
    ).toBe(true);
  });

  it("closes every tab the chat's agents opened, one the person used too", async () => {
    const chat = await chatFor();
    const opened: OpenedTab[] = [
      { id: browserTargetOf(StoreId.newTabId()) },
      { id: browserTargetOf(StoreId.newTabId()), usedByPerson: true },
    ];
    await setChatState(chatDir(chat), { openedTabs: opened });
    const closed: string[] = [];

    await trashChat({
      browser,
      id: chat,
      tabHost: {
        tabs: tabsAnswering(({ action }) => {
          if (action.kind === "close") {
            closed.push(action.tabId);
          }
          return action.kind === "list" ? undefined : {};
        }),
      },
      trash,
      workspace,
    });

    expect(closed).toEqual(opened.map(({ id }) => id));
  });

  it("forgets what the chat was allowed and refused, and only that chat's", async () => {
    const chat = await chatFor();
    const otherChat = await chatFor(
      undefined,
      ChatIdSchema.parse("2026-09-24-other"),
    );
    const notes = path.join(rootDir, "Notes");
    await grantFolder({ chatId: chat, path: notes, source: "card" });
    await setDenied(chat, "folder", path.join(rootDir, "Taxes"), true);
    await grantFolder({ chatId: otherChat, path: notes, source: "card" });

    await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    const { chats } = await readPermissionSettings();
    expect(Object.keys(chats)).toEqual([otherChat]);
  });

  it("trashes the chat's work folder too, without the packages it can rebuild", async () => {
    const chat = await chatFor();
    const work = workDir(chat);
    await fs.mkdir(path.join(work, "work"), { recursive: true });
    await fs.writeFile(path.join(work, "work", "report.md"), "made");
    await fs.mkdir(path.join(work, "node_modules", "left-pad"), {
      recursive: true,
    });
    const otherChat = await chatFor(
      undefined,
      ChatIdSchema.parse("2026-09-24-other"),
    );
    await fs.mkdir(workDir(otherChat), { recursive: true });
    const trashedWithPackages: boolean[] = [];
    trash = {
      ...STUB_TRASH,
      move: async (item) => {
        trashedWithPackages.push(
          await fs.access(path.join(item, "node_modules")).then(
            () => true,
            () => false,
          ),
        );
        trashed.push(path.relative(rootDir, item));
        await fs.rm(item, { force: true, recursive: true });
        return null;
      },
    };

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    expect(result.isOk()).toBe(true);
    expect(trashed).toEqual([
      path.join("chats", chat),
      path.join("machine", "work", chat),
    ]);
    expect(trashedWithPackages).toEqual([false, false]);
    await expect(fs.access(workDir(otherChat))).resolves.toBeUndefined();
  });

  it("leaves a work folder reached through a link, and the packages where it leads", async () => {
    const chat = await chatFor();
    const elsewhere = path.join(rootDir, "Projects", "site");
    await fs.mkdir(path.join(elsewhere, "node_modules", "left-pad"), {
      recursive: true,
    });
    await fs.mkdir(path.dirname(workDir(chat)), { recursive: true });
    await fs.symlink(elsewhere, workDir(chat));

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    expect(result.isOk()).toBe(true);
    expect(trashed).toEqual([path.join("chats", chat)]);
    expect(await fs.readdir(path.join(elsewhere, "node_modules"))).toEqual([
      "left-pad",
    ]);
  });

  it("removes the chat when its work folder will not go, and reports it", async () => {
    const chat = await chatFor();
    const work = workDir(chat);
    await fs.mkdir(path.join(work, "work"), { recursive: true });
    const reported: unknown[] = [];
    onTestFinished(
      installReporter((error: unknown) => {
        reported.push(error);
      }),
    );
    trash = {
      ...STUB_TRASH,
      move: async (item) => {
        if (item === work) {
          throw new Error("A file in it is open");
        }
        trashed.push(path.relative(rootDir, item));
        await fs.rm(item, { force: true, recursive: true });
        return null;
      },
    };

    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const pending = trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });
    let settled = false;
    void pending.finally(() => {
      settled = true;
    });
    while (!settled) {
      await vi.advanceTimersByTimeAsync(500);
      await new Promise((resolve) => setImmediate(resolve));
    }
    const result = await pending;
    vi.useRealTimers();

    expect(result.isOk()).toBe(true);
    expect(trashed).toEqual([path.join("chats", chat)]);
    expect(resolveChat(chat)).toBeUndefined();
    expect(reported).toEqual([new Error("A file in it is open")]);
  });

  it("lets the chat start sessions again when trashing it fails", async () => {
    const chat = await chatFor();
    const sent: string[] = [];
    trash = {
      ...STUB_TRASH,
      move: () => Promise.reject(new Error("The Trash is full")),
    };

    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const pending = trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace: fakeWorkspace({ sent }),
    });
    let settled = false;
    void pending.finally(() => {
      settled = true;
    });
    while (!settled) {
      await vi.advanceTimersByTimeAsync(500);
      await new Promise((resolve) => setImmediate(resolve));
    }
    const result = await pending;
    vi.useRealTimers();

    expect(result.isErr()).toBe(true);
    expect(sent).toEqual(["prepareToTrashChat", "removeChatBeingTrashed"]);
  });

  it("refuses a chat already being trashed, leaving the first trash to finish", async () => {
    const chat = await chatFor();
    const sent: string[] = [];

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace: fakeWorkspace({ sent, trashing: [chat] }),
    });

    expect(result.isErr()).toBe(true);
    expect(sent).toEqual([]);
    expect(trashed).toEqual([]);
  });

  it("waits for the chat's sessions to end before its folders go", async () => {
    const chat = await chatFor();
    let running = true;
    setTimeout(() => {
      running = false;
    }, 200);
    const runningWhenTrashed: boolean[] = [];
    trash = {
      ...STUB_TRASH,
      move: async (item) => {
        runningWhenTrashed.push(running);
        await fs.rm(item, { force: true, recursive: true });
        return null;
      },
    };

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace: fakeWorkspace({
        running: () => running,
      }),
    });

    expect(result.isOk()).toBe(true);
    expect(runningWhenTrashed).toEqual([false]);
  });

  it("refuses a write landing after the records went, so the folder stays gone", async () => {
    const chat = await chatFor();
    const records = chatDir(chat);
    const lateWrites: string[] = [];
    trash = {
      ...STUB_TRASH,
      move: async (item) => {
        await fs.rm(item, { force: true, recursive: true });
        if (item === records) {
          // A stopped turn writing how it ended, after its folder went.
          await writtenIn(chat).catch((error: unknown) => {
            lateWrites.push(error instanceof Error ? error.message : "");
          });
        }
        return null;
      },
    };

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    expect(result.isOk()).toBe(true);
    expect(lateWrites).toEqual(["The chat is being deleted"]);
    await expect(fs.access(records)).rejects.toThrow();
  });

  it("tries the trash again while something lets go of the folder", async () => {
    const chat = await chatFor();
    let tries = 0;
    trash = {
      ...STUB_TRASH,
      move: async (item) => {
        tries += 1;
        if (tries === 1) {
          throw new Error("A file in it is open");
        }
        trashed.push(path.relative(rootDir, item));
        await fs.rm(item, { force: true, recursive: true });
        return null;
      },
    };

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    expect(result.isOk()).toBe(true);
    expect(trashed).toEqual([path.join("chats", chat)]);
    expect(resolveChat(chat)).toBeUndefined();
  });

  it("puts a trashed chat back with its tasks from the Trash", async () => {
    const chat = await chatFor();
    await chatTaskFor(chat, { title: "First task" });
    await fs.mkdir(workDir(chat), { recursive: true });
    await fs.writeFile(path.join(workDir(chat), "notes.txt"), "kept");
    const bin = path.join(rootDir, "bin");
    await fs.mkdir(bin);
    const inBin = new Map<string, string>();
    trash = {
      ...trash,
      putBack: async (id) => {
        await fs.rename(path.join(bin, id), inBin.get(id) ?? "");
      },
      move: async (item) => {
        const id = `item-${inBin.size}`;
        inBin.set(id, item);
        await fs.rename(item, path.join(bin, id));
        return id;
      },
    };

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });
    const putBack = result.isOk() ? result.value.putBack : null;
    expect(putBack).toEqual(["item-0", "item-1"]);
    expect(resolveChat(chat)).toBeUndefined();

    const heard: RecordChanged[] = [];
    const stop = publisher.subscribe("record.changed", (change) => {
      heard.push(change);
    });
    await putBackChat({
      id: chat,
      putBack: putBack ?? [],
      trash,
    });
    stop();

    expect(resolveChat(chat)).toBe(chat);
    // What reads chats by their changes (a schedule) hears it is back.
    expect(heard).toContainEqual({ id: chat, kind: "session" });
    expect((await listChildTasks(chat)).map((task) => task.title)).toEqual([
      "First task",
    ]);
    await expect(
      fs.readFile(path.join(workDir(chat), "notes.txt"), "utf8"),
    ).resolves.toBe("kept");
  });

  it("puts a chat back over a folder of it that came back meanwhile, keeping both", async () => {
    const chat = await chatFor();
    const here = path.join(rootDir, "chats", chat);
    const theirs = "ses_01K7A000000000000000000002.dev_BBBBBBBB.jsonl";
    await fs.writeFile(path.join(here, theirs), "line 0\n");
    await fs.writeFile(path.join(here, "state.dev_BBBBBBBB.json"), "{}");
    const before = (await fs.readdir(here)).toSorted();
    const bin = path.join(rootDir, "bin");
    await fs.mkdir(bin);
    const inBin = new Map<string, string>();
    trash = {
      ...trash,
      // As the app's Trash does, refusing a name that is taken.
      putBack: async (id) => {
        const to = inBin.get(id) ?? "";
        if (await fs.stat(to).catch(() => undefined)) {
          throw new Error(
            `Something named ${path.basename(to)} is already there.`,
          );
        }
        await fs.rename(path.join(bin, id), to);
      },
      move: async (item) => {
        const id = `item-${inBin.size}`;
        inBin.set(id, item);
        await fs.rename(item, path.join(bin, id));
        return id;
      },
    };
    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });
    const putBack = result.isOk() ? result.value.putBack : null;

    // Another device sent into the chat after the trash, and the copier
    // here took that in.
    await fs.mkdir(here, { recursive: true });
    await fs.writeFile(path.join(here, theirs), "line 0\nline 1\n");
    await fs.writeFile(path.join(here, "state.dev_BBBBBBBB.json"), '{"n":1}');
    await fs.writeFile(path.join(here, "notes.txt"), "only here");

    await putBackChat({
      id: chat,
      putBack: putBack ?? [],
      trash,
    });

    expect((await fs.readdir(here)).toSorted()).toEqual(
      [...before, "notes.txt"].toSorted(),
    );
    await expect(fs.readFile(path.join(here, theirs), "utf8")).resolves.toBe(
      "line 0\nline 1\n",
    );
    await expect(
      fs.readFile(path.join(here, "state.dev_BBBBBBBB.json"), "utf8"),
    ).resolves.toBe('{"n":1}');
    const asides = path.join(rootDir, "asides", "chats", chat);
    const [aside] = await fs.readdir(asides);
    await expect(
      fs.readFile(path.join(asides, aside ?? ""), "utf8"),
    ).resolves.toBe("{}");
    expect(resolveChat(chat)).toBe(chat);
    expect((await fs.readdir(path.join(rootDir, "chats"))).sort()).toEqual([
      chat,
    ]);
  });

  it("finishes a put back cut short after it moved a folder of the chat aside", async () => {
    const chat = await chatFor();
    const before = (
      await fs.readdir(path.join(rootDir, "chats", chat))
    ).toSorted();
    const bin = path.join(rootDir, "bin");
    await fs.mkdir(bin);
    const inBin = new Map<string, string>();
    trash = {
      ...trash,
      putBack: async (id) => {
        await fs.rename(path.join(bin, id), inBin.get(id) ?? "");
      },
      move: async (item) => {
        const id = `item-${inBin.size}`;
        inBin.set(id, item);
        await fs.rename(item, path.join(bin, id));
        return id;
      },
    };
    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });
    const putBack = result.isOk() ? result.value.putBack : null;
    // The app ended just after a put back moved a folder of the chat made
    // meanwhile out of the way.
    const aside = path.join(rootDir, "chats", `.${chat}.1a2b3c4d.tmp`);
    await fs.mkdir(aside);
    await fs.writeFile(path.join(aside, "notes.txt"), "only here");

    await putBackChat({
      id: chat,
      putBack: putBack ?? [],
      trash,
    });

    const here = path.join(rootDir, "chats", chat);
    expect((await fs.readdir(here)).toSorted()).toEqual(
      [...before, "notes.txt"].toSorted(),
    );
    expect(await fs.readdir(path.join(rootDir, "chats"))).toEqual([chat]);
  });

  it("offers no way back where the Trash can't put the chat back", async () => {
    const chat = await chatFor();

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      trash,
      workspace,
    });

    expect(result.isOk() && result.value.putBack).toBeNull();
  });
});
