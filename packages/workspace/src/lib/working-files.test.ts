import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { publisher } from "../rpc/publisher";
import { ChatWrites } from "./chat-writes";
import { workDir, workFoldersRoot } from "./work-dir";
import { setWatcherWorkerFactory, watch } from "./watcher-worker/client";
import { type WorkspaceTrash } from "./workspace-trash";
import {
  listWorkingFiles,
  putBackWorkingFiles,
  trashWorkingFiles,
} from "./working-files";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { STUB_TRASH } from "../test/helpers/stub-trash";

/** Chats with a session running. */
const running = new Set<ChatId>();

// The workspace is more than a test builds; this stands in for the parts
// the move and a chat's row read, which chats run a session and which are
// being trashed, read again at each use.
const workspace = recordingWorkspace({
  state: {
    chatsBeingTrashed: [],
    get sessionRefsByChatId() {
      return new Map(
        [...running].map((chatId) => [
          chatId,
          [
            {
              getSnapshot: () => ({
                context: { sessionId: StoreId.newSessionId(), whenDone: [] },
                status: "active",
                tags: new Set(["agent.alive"]),
              }),
            },
          ],
        ]),
      );
    },
  },
});

beforeAll(() => {
  // What a chat's row reads to tell whether it is working.
});

afterEach(() => {
  running.clear();
  setWatcherWorkerFactory(undefined);
});

/** A Trash that keeps what it is given under an id, and puts it back where it was. */
function undoableTrash(): WorkspaceTrash {
  const dir = path.join(workFoldersRoot(), "test-trash");
  const from = new Map<string, string>();
  return {
    putBack: (id) => {
      const at = from.get(id);
      if (at === undefined) {
        throw new Error("That was already restored.");
      }
      fs.renameSync(path.join(dir, id), at);
      from.delete(id);
      return Promise.resolve();
    },
    move: (at) => {
      const id = StoreId.newPartId();
      fs.mkdirSync(dir, { recursive: true });
      fs.renameSync(at, path.join(dir, id));
      from.set(id, at);
      return Promise.resolve(id);
    },
  };
}

/** The chats whose work folders are listed. */
async function listedIds(trash: WorkspaceTrash) {
  return (await listWorkingFiles(workspace, trash)).map((each) => each.chatId);
}

/** A chat someone sent a message in, its work folder holding `files`. */
async function chatWith(title: string, files: Record<string, string>) {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await ChatWrites.setting(chatId, sessionId, {
    field: "title",
    value: { auto: false, text: title },
  });
  const messageId = StoreId.newMessageId();
  const message: SessionMessage.UserWithParts = {
    id: messageId,
    metadata: { createdAt: new Date(), sessionId },
    parts: [
      {
        metadata: {
          createdAt: new Date(),
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        text: "Make me a thing",
        type: "text",
      },
    ],
    role: "user",
  };
  await ChatWrites.saveMessageWithParts(message, chatId);
  const dir = workDir(chatId);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return chatId;
}

describe("listWorkingFiles", () => {
  it("lists chats' work folders biggest first, counting nested files and leaving empty ones out", async () => {
    const ids = [
      await chatWith("Small", { "notes.md": "x".repeat(10) }),
      await chatWith("Big", {
        "clone/src/a.ts": "x".repeat(600),
        "b.csv": "x".repeat(400),
      }),
      await chatWith("Empty", {}),
    ];

    const listed = (await listWorkingFiles(workspace, STUB_TRASH)).filter(
      (each) => ids.includes(each.chatId),
    );

    expect(
      listed.map(({ bytes, files, title }) => [title, bytes, files]),
    ).toEqual([
      ["Big", 1000, 2],
      ["Small", 10, 1],
    ]);
  });

  it("counts a file with two names in the folder once", async () => {
    const chatId = await chatWith("Build", { "deps/lib.o": "x".repeat(500) });
    const dir = workDir(chatId);
    fs.mkdirSync(path.join(dir, "incremental"));
    fs.linkSync(
      path.join(dir, "deps/lib.o"),
      path.join(dir, "incremental/lib.o"),
    );

    const listed = (await listWorkingFiles(workspace, STUB_TRASH)).find(
      (each) => each.chatId === chatId,
    );

    expect(listed).toMatchObject({ bytes: 500, files: 1 });
  });

  it.skipIf(process.platform === "win32")(
    "leaves out what a link to a folder leads to",
    async () => {
      const chatId = await chatWith("Linked", { "own.md": "x".repeat(20) });
      const outside = fs.mkdtempSync(path.join(workFoldersRoot(), "outside-"));
      fs.mkdirSync(path.join(outside, "deep"));
      fs.writeFileSync(path.join(outside, "deep/big.bin"), "x".repeat(900));
      fs.symlinkSync(outside, path.join(workDir(chatId), "documents"));

      const listed = (await listWorkingFiles(workspace, STUB_TRASH)).find(
        (each) => each.chatId === chatId,
      );

      expect(listed?.bytes).toBe(20);
    },
  );
});

describe("trashWorkingFiles", () => {
  it("moves the work folder to the Trash, keeps the chat, and puts the files back", async () => {
    const trash = undoableTrash();
    const chatId = await chatWith("Report", { "report.html": "<p>hi</p>" });

    const trashed = await trashWorkingFiles({
      chatId,
      trash,
      workspace,
    });

    const putBack = trashed._unsafeUnwrap().putBack;
    expect(putBack).not.toBeNull();
    expect(fs.existsSync(workDir(chatId))).toBe(false);
    expect(await listedIds(trash)).not.toContain(chatId);

    await putBackWorkingFiles({
      chatId,
      putBack: putBack ?? "",
      trash,
      workspace,
    });

    expect(
      fs.readFileSync(path.join(workDir(chatId), "report.html"), "utf8"),
    ).toBe("<p>hi</p>");
    expect(await listedIds(trash)).toContain(chatId);
  });

  it("leaves the versions a chat kept, and joins the files to them on the way back", async () => {
    const trash = undoableTrash();
    const chatId = await chatWith("Edits", {
      "Versions/menu.md": "earlier",
      "draft.md": "draft",
    });
    const versions = path.join(workDir(chatId), "Versions/menu.md");

    const putBack = (
      await trashWorkingFiles({ chatId, trash, workspace })
    )._unsafeUnwrap().putBack;
    expect(fs.readdirSync(workDir(chatId))).toEqual(["Versions"]);
    expect(fs.readFileSync(versions, "utf8")).toBe("earlier");
    expect(await listedIds(trash)).not.toContain(chatId);

    await putBackWorkingFiles({
      chatId,
      putBack: putBack ?? "",
      trash,
      workspace,
    });
    expect(fs.readdirSync(workDir(chatId)).toSorted()).toEqual([
      "Versions",
      "draft.md",
    ]);
    expect(fs.readFileSync(versions, "utf8")).toBe("earlier");
  });

  it.each([
    ["nothing", {}],
    ["only the versions the chat kept", { "Versions/menu.md": "earlier" }],
  ])(
    "has nothing to move where an earlier move left %s, and says when files go and come back",
    async (_left, versions) => {
      const trash = undoableTrash();
      const chatId = await chatWith("Twice", { ...versions, "draft.md": "x" });
      const window = new AbortController();
      const heard = publisher.subscribe("workingFiles.changed", {
        signal: window.signal,
      });
      const move = () => trashWorkingFiles({ chatId, trash, workspace });

      const first = (await move())._unsafeUnwrap();
      const second = (await move())._unsafeUnwrap();

      expect(first).toEqual({ moved: true, putBack: expect.any(String) });
      expect(second).toEqual({ moved: false, putBack: null });
      const gone = { chatId, files: null };
      expect((await heard.next()).value).toEqual(gone);
      // A window that never heard of the first still lists them.
      expect((await heard.next()).value).toEqual(gone);
      // What the first move took still comes back.
      await putBackWorkingFiles({
        chatId,
        putBack: first.putBack ?? "",
        trash,
        workspace,
      });
      const listed = await listWorkingFiles(workspace, trash);
      expect((await heard.next()).value).toEqual({
        chatId,
        files: listed.find((each) => each.chatId === chatId),
      });
      expect(listed.map((each) => each.chatId)).toContain(chatId);
      window.abort();
    },
  );

  it("answers a second move asked for while the first is under way with how that one went", async () => {
    const chatId = await chatWith("Two windows", {
      "draft.md": "x",
      "node_modules/pkg/index.js": "x",
    });
    const trash = undoableTrash();
    const refused: WorkspaceTrash = {
      ...trash,
      move: () => Promise.reject(new Error("The file is in use.")),
    };
    const both = async (trashIs: WorkspaceTrash) => {
      const move = () =>
        trashWorkingFiles({ chatId, trash: trashIs, workspace });
      const first = move();
      // The folder is set aside by then, with its packages still being deleted.
      await vi.waitFor(() => {
        expect(fs.existsSync(workDir(chatId))).toBe(false);
      });
      return await Promise.all([first, move()]);
    };

    const failed = await both(refused);
    expect(failed.map((each) => each._unsafeUnwrapErr().message)).toEqual([
      "The file is in use.",
      "The file is in use.",
    ]);
    expect(await listedIds(trash)).toContain(chatId);

    const worked = await both(trash);
    expect(worked.map((each) => each._unsafeUnwrap())).toEqual([
      { moved: true, putBack: expect.any(String) },
      { moved: false, putBack: null },
    ]);
  });

  // Only Windows refuses to move a folder with a watched one in it.
  it.runIf(process.platform === "win32")(
    "moves and puts back a folder whose own folders Files is watching",
    async () => {
      setWatcherWorkerFactory(
        (options) =>
          new Worker(
            new URL("watcher-worker/worker.ts", import.meta.url),
            options,
          ),
      );
      const watchUntilHeard = async (folder: string) => {
        const heard = vi.fn();
        watch(folder, heard).on("error", () => undefined);
        await vi.waitFor(
          () => {
            fs.writeFileSync(path.join(folder, "a.md"), String(Date.now()));
            expect(heard).toHaveBeenCalled();
          },
          { timeout: 10_000 },
        );
      };
      const trash = undoableTrash();
      const chatId = await chatWith("Watched", {
        "Versions/old/a.md": "earlier",
        "site/a.md": "x",
      });
      await watchUntilHeard(path.join(workDir(chatId), "site"));

      const trashed = await trashWorkingFiles({ chatId, trash, workspace });

      const putBack = trashed._unsafeUnwrap().putBack ?? "";
      expect(fs.readdirSync(workDir(chatId))).toEqual(["Versions"]);

      await watchUntilHeard(path.join(workDir(chatId), "Versions", "old"));
      await putBackWorkingFiles({ chatId, putBack, trash, workspace });

      expect(fs.readdirSync(workDir(chatId)).toSorted()).toEqual([
        "Versions",
        "site",
      ]);
    },
    30_000,
  );

  it("refuses while the chat is working and leaves its files", async () => {
    const chatId = await chatWith("Busy", { "draft.md": "x" });
    running.add(chatId);

    const trashed = await trashWorkingFiles({
      chatId,
      trash: undoableTrash(),
      workspace,
    });

    expect(trashed._unsafeUnwrapErr().message).toBe(
      "This chat is working. Try again when it’s done.",
    );
    expect(fs.existsSync(path.join(workDir(chatId), "draft.md"))).toBe(true);
  });

  it("keeps files the chat made since, and says it couldn't put the old ones back", async () => {
    const trash = undoableTrash();
    const chatId = await chatWith("Again", { "old.md": "old" });
    const putBack = (
      await trashWorkingFiles({ chatId, trash, workspace })
    )._unsafeUnwrap().putBack;
    fs.mkdirSync(workDir(chatId), { recursive: true });
    fs.writeFileSync(path.join(workDir(chatId), "new.md"), "new");

    await expect(
      putBackWorkingFiles({
        chatId,
        putBack: putBack ?? "",
        trash,
        workspace,
      }),
    ).rejects.toThrow("This chat has made new files since.");
    expect(fs.readdirSync(workDir(chatId))).toEqual(["new.md"]);
  });

  it("leaves the files in the Trash when the chat started working since", async () => {
    const trash = undoableTrash();
    const chatId = await chatWith("Started", { "old.md": "old" });
    const putBack = (
      await trashWorkingFiles({ chatId, trash, workspace })
    )._unsafeUnwrap().putBack;
    fs.mkdirSync(workDir(chatId), { recursive: true });
    running.add(chatId);

    await expect(
      putBackWorkingFiles({
        chatId,
        putBack: putBack ?? "",
        trash,
        workspace,
      }),
    ).rejects.toThrow("This chat started working");
    // The shell's folder is still the one it is in.
    expect(fs.readdirSync(workDir(chatId))).toEqual([]);
  });
});
