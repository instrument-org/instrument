import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type WorkspaceActorRef } from "../machines/workspace";
import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { type WorkspaceConfig } from "../types";
import { ChatWrites } from "./chat-writes";
import { workDir, workFoldersRoot } from "./work-dir";
import { setWorkspaceActorRef } from "./workspace-actor-ref";
import { getWorkspaceConfig } from "./workspace-config";
import {
  listWorkingFiles,
  putBackWorkingFiles,
  trashWorkingFiles,
} from "./working-files";

/** Chats with a session running. */
const running = new Set<ChatId>();

// The workspace machine is more than a test builds; this stands in for the
// parts the move and a chat's row read, which chats run a session and
// which are being trashed, so it is a different type than the one it is passed as.
const workspaceRef = {
  getSnapshot: () => ({
    context: {
      chatsBeingTrashed: [],
      sessionRefsByChatId: new Map(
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
      ),
    },
  }),
} as unknown as WorkspaceActorRef;

beforeAll(() => {
  // What a chat's row reads to tell whether it is working.
  setWorkspaceActorRef(workspaceRef);
});

afterEach(() => {
  running.clear();
});

/** A Trash that keeps what it is given under an id, and puts it back where it was. */
function withTrash(): WorkspaceConfig {
  const config = getWorkspaceConfig();
  const trash = path.join(workFoldersRoot(), "test-trash");
  const from = new Map<string, string>();
  return {
    ...config,
    putBackFromTrash: (id) => {
      const at = from.get(id);
      if (at === undefined) {
        throw new Error("That was already restored.");
      }
      fs.renameSync(path.join(trash, id), at);
      from.delete(id);
      return Promise.resolve();
    },
    trashItemUndoably: (at) => {
      const id = StoreId.newPartId();
      fs.mkdirSync(trash, { recursive: true });
      fs.renameSync(at, path.join(trash, id));
      from.set(id, at);
      return Promise.resolve(id);
    },
  };
}

/** The chats whose work folders are listed. */
async function listedIds(config: WorkspaceConfig) {
  return (await listWorkingFiles(config)).map((each) => each.chatId);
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

    const listed = (await listWorkingFiles()).filter((each) =>
      ids.includes(each.chatId),
    );

    expect(listed.map(({ bytes, title }) => [title, bytes])).toEqual([
      ["Big", 1000],
      ["Small", 10],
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

    const listed = (await listWorkingFiles()).find(
      (each) => each.chatId === chatId,
    );

    expect(listed?.bytes).toBe(500);
  });

  it.skipIf(process.platform === "win32")(
    "leaves out what a link to a folder leads to",
    async () => {
      const chatId = await chatWith("Linked", { "own.md": "x".repeat(20) });
      const outside = fs.mkdtempSync(path.join(workFoldersRoot(), "outside-"));
      fs.mkdirSync(path.join(outside, "deep"));
      fs.writeFileSync(path.join(outside, "deep/big.bin"), "x".repeat(900));
      fs.symlinkSync(outside, path.join(workDir(chatId), "documents"));

      const listed = (await listWorkingFiles()).find(
        (each) => each.chatId === chatId,
      );

      expect(listed?.bytes).toBe(20);
    },
  );
});

describe("trashWorkingFiles", () => {
  it("moves the work folder to the Trash, keeps the chat, and puts the files back", async () => {
    const config = withTrash();
    const chatId = await chatWith("Report", { "report.html": "<p>hi</p>" });

    const trashed = await trashWorkingFiles({
      chatId,
      workspaceConfig: config,
      workspaceRef,
    });

    const putBack = trashed._unsafeUnwrap().putBack;
    expect(putBack).not.toBeNull();
    expect(fs.existsSync(workDir(chatId))).toBe(false);
    expect(await listedIds(config)).not.toContain(chatId);

    await putBackWorkingFiles({
      chatId,
      putBack: putBack ?? "",
      workspaceConfig: config,
      workspaceRef,
    });

    expect(
      fs.readFileSync(path.join(workDir(chatId), "report.html"), "utf8"),
    ).toBe("<p>hi</p>");
    expect(await listedIds(config)).toContain(chatId);
  });

  it("leaves the versions a chat kept, and joins the files to them on the way back", async () => {
    const config = withTrash();
    const chatId = await chatWith("Edits", {
      "Versions/menu.md": "earlier",
      "draft.md": "draft",
    });
    const versions = path.join(workDir(chatId), "Versions/menu.md");

    const putBack = (
      await trashWorkingFiles({ chatId, workspaceConfig: config, workspaceRef })
    )._unsafeUnwrap().putBack;
    expect(fs.readdirSync(workDir(chatId))).toEqual(["Versions"]);
    expect(fs.readFileSync(versions, "utf8")).toBe("earlier");
    expect(await listedIds(config)).not.toContain(chatId);

    await putBackWorkingFiles({
      chatId,
      putBack: putBack ?? "",
      workspaceConfig: config,
      workspaceRef,
    });
    expect(fs.readdirSync(workDir(chatId)).toSorted()).toEqual([
      "Versions",
      "draft.md",
    ]);
    expect(fs.readFileSync(versions, "utf8")).toBe("earlier");
  });

  it("refuses while the chat is working and leaves its files", async () => {
    const chatId = await chatWith("Busy", { "draft.md": "x" });
    running.add(chatId);

    const trashed = await trashWorkingFiles({
      chatId,
      workspaceConfig: withTrash(),
      workspaceRef,
    });

    expect(trashed._unsafeUnwrapErr().message).toBe(
      "This chat is working. Try again when it’s done.",
    );
    expect(fs.existsSync(path.join(workDir(chatId), "draft.md"))).toBe(true);
  });

  it("keeps files the chat made since, and says it couldn't put the old ones back", async () => {
    const config = withTrash();
    const chatId = await chatWith("Again", { "old.md": "old" });
    const putBack = (
      await trashWorkingFiles({ chatId, workspaceConfig: config, workspaceRef })
    )._unsafeUnwrap().putBack;
    fs.mkdirSync(workDir(chatId), { recursive: true });
    fs.writeFileSync(path.join(workDir(chatId), "new.md"), "new");

    await expect(
      putBackWorkingFiles({
        chatId,
        putBack: putBack ?? "",
        workspaceConfig: config,
        workspaceRef,
      }),
    ).rejects.toThrow("This chat has made new files since.");
    expect(fs.readdirSync(workDir(chatId))).toEqual(["new.md"]);
  });

  it("leaves the files in the Trash when the chat started working since", async () => {
    const config = withTrash();
    const chatId = await chatWith("Started", { "old.md": "old" });
    const putBack = (
      await trashWorkingFiles({ chatId, workspaceConfig: config, workspaceRef })
    )._unsafeUnwrap().putBack;
    fs.mkdirSync(workDir(chatId), { recursive: true });
    running.add(chatId);

    await expect(
      putBackWorkingFiles({
        chatId,
        putBack: putBack ?? "",
        workspaceConfig: config,
        workspaceRef,
      }),
    ).rejects.toThrow("This chat started working");
    // The shell's folder is still the one it is in.
    expect(fs.readdirSync(workDir(chatId))).toEqual([]);
  });
});
