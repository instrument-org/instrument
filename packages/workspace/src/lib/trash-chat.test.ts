import fs from "node:fs/promises";
import { omit } from "radashi";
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
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../test/helpers/chat-task";
import { grantFolder } from "./chat/grants";
import { ChatReads } from "./chat-reads";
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
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { installReporter } from "./reporter";
import { recordingWorkspace } from "../test/helpers/recording-workspace";

let rootDir: string;
let trashed: string[];

/**
 * A workspace with no session running unless `running` says one is
 * still active, which notes each call it gets in `sent`.
 */
function fakeWorkspaceRef({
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

const workspaceRef = fakeWorkspaceRef();
const browser = createStubBrowserConfig();

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "trash-chat-"));
  trashed = [];
  setWorkspaceConfig({
    // A test that puts a chat back sets its own Trash.
    ...omit(getWorkspaceConfig(), ["putBackFromTrash", "trashItemUndoably"]),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    legacyTasksDir: WorkspaceDirSchema.parse(path.join(rootDir, "tasks")),
    trashItem: async (item: string) => {
      trashed.push(path.relative(rootDir, item));
      await fs.rm(item, { force: true, recursive: true });
    },
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(rootDir, "machine", "work"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(rootDir, "machine"),
    ),
  });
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
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: async (item: string) => {
        trashedWithPackages.push(
          await fs.access(path.join(item, "node_modules")).then(
            () => true,
            () => false,
          ),
        );
        trashed.push(path.relative(rootDir, item));
        await fs.rm(item, { force: true, recursive: true });
      },
    });

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: async (item: string) => {
        if (item === work) {
          throw new Error("A file in it is open");
        }
        trashed.push(path.relative(rootDir, item));
        await fs.rm(item, { force: true, recursive: true });
      },
    });

    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const pending = trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: () => Promise.reject(new Error("The Trash is full")),
    });

    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const pending = trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: fakeWorkspaceRef({ sent }),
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
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: fakeWorkspaceRef({ sent, trashing: [chat] }),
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: async (item: string) => {
        runningWhenTrashed.push(running);
        await fs.rm(item, { force: true, recursive: true });
      },
    });

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: fakeWorkspaceRef({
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: async (item: string) => {
        await fs.rm(item, { force: true, recursive: true });
        if (item === records) {
          // A stopped turn writing how it ended, after its folder went.
          await writtenIn(chat).catch((error: unknown) => {
            lateWrites.push(error instanceof Error ? error.message : "");
          });
        }
      },
    });

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
    });

    expect(result.isOk()).toBe(true);
    expect(lateWrites).toEqual(["The chat is being deleted"]);
    await expect(fs.access(records)).rejects.toThrow();
  });

  it("tries the trash again while something lets go of the folder", async () => {
    const chat = await chatFor();
    let tries = 0;
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      trashItem: async (item: string) => {
        tries += 1;
        if (tries === 1) {
          throw new Error("A file in it is open");
        }
        trashed.push(path.relative(rootDir, item));
        await fs.rm(item, { force: true, recursive: true });
      },
    });

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      putBackFromTrash: async (id) => {
        await fs.rename(path.join(bin, id), inBin.get(id) ?? "");
      },
      trashItemUndoably: async (item) => {
        const id = `item-${inBin.size}`;
        inBin.set(id, item);
        await fs.rename(item, path.join(bin, id));
        return id;
      },
    });

    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
      workspaceConfig: getWorkspaceConfig(),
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      // As the app's Trash does, refusing a name that is taken.
      putBackFromTrash: async (id) => {
        const to = inBin.get(id) ?? "";
        if (await fs.stat(to).catch(() => undefined)) {
          throw new Error(
            `Something named ${path.basename(to)} is already there.`,
          );
        }
        await fs.rename(path.join(bin, id), to);
      },
      trashItemUndoably: async (item) => {
        const id = `item-${inBin.size}`;
        inBin.set(id, item);
        await fs.rename(item, path.join(bin, id));
        return id;
      },
    });
    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
      workspaceConfig: getWorkspaceConfig(),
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
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      putBackFromTrash: async (id) => {
        await fs.rename(path.join(bin, id), inBin.get(id) ?? "");
      },
      trashItemUndoably: async (item) => {
        const id = `item-${inBin.size}`;
        inBin.set(id, item);
        await fs.rename(item, path.join(bin, id));
        return id;
      },
    });
    const result = await trashChat({
      browser,
      tabHost: {},
      id: chat,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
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
      workspaceConfig: getWorkspaceConfig(),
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
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef,
    });

    expect(result.isOk() && result.value.putBack).toBeNull();
  });
});
