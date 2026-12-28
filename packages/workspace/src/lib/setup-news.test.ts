import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  MEMORY_FOLDER_NAME,
  SKILLS_FOLDER_NAME,
  PROJECT_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "../constants";
import { ChatReads } from "./chat-reads";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { writeBaseline, writeMessage } from "../test/helpers/told-history";
import { withTestRecords } from "../test/helpers/with-test-records";
import { createSession } from "./create-session";
import { forgetChatFolders } from "./record-folders";
import {
  createSetupNewsPart,
  currentSkills,
  skillsToldByTurn,
} from "./setup-news";
import { setupTouchesBetween, snapshotSetup } from "./setup-snapshot";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

withTestRecords();

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "setup-news-")),
  );
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
  await fs.rm(rootDir, { force: true, recursive: true });
});

async function write(relative: string, text = "x\n") {
  const file = path.join(rootDir, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

const skill = (name: string, file = "SKILL.md") =>
  path.join(SKILLS_FOLDER_NAME, name, file);

describe("setupTouchesBetween", () => {
  it("names the workspace's own instructions once their text changes", async () => {
    await write(PROJECT_FILE_NAME, "Be brief\n");
    const before = await snapshotSetup();
    await write("notes.md");
    expect(setupTouchesBetween(before, await snapshotSetup())).toEqual([]);

    await write(PROJECT_FILE_NAME, "Be kind\n");
    expect(setupTouchesBetween(before, await snapshotSetup())).toEqual([
      { existedBefore: true, kind: "instructions", name: "workspace" },
    ]);
  });

  it("names each item added, changed or removed, by whether it was there", async () => {
    await write(skill("tidy"));
    await write(skill("stale"));
    await write(path.join(MEMORY_FOLDER_NAME, "mornings.md"));
    await write(path.join(PROJECTS_FOLDER_NAME, "Travel", PROJECT_FILE_NAME));
    const before = await snapshotSetup();

    await write(skill("tidy", "run.sh"));
    await fs.rm(path.join(rootDir, SKILLS_FOLDER_NAME, "stale"), {
      recursive: true,
    });
    await write(path.join(MEMORY_FOLDER_NAME, "mornings.md"), "Later.\n");
    // A folder with no SKILL.md is not a skill, so writing in one is no news.
    await write(skill("loose", "notes.md"));

    expect(
      setupTouchesBetween(before, await snapshotSetup()).toSorted((a, b) =>
        a.name.localeCompare(b.name),
      ),
    ).toEqual([
      { existedBefore: true, kind: "memory", name: "mornings" },
      { existedBefore: true, kind: "skill", name: "stale" },
      { existedBefore: true, kind: "skill", name: "tidy" },
    ]);
  });

  it("skips what an install or a build leaves in an item", async () => {
    await write(skill("web"));
    const before = await snapshotSetup();

    await write(skill("web", "node_modules/left-pad/index.js"));
    await write(skill("web", ".venv/bin/python"));
    await write(skill("web", ".git/HEAD"));

    expect(setupTouchesBetween(before, await snapshotSetup())).toEqual([]);
  });

  // A file with contents and no blocks on disk is how macOS shows one kept in
  // the cloud; a sparse file looks the same to `lstat`.
  it.runIf(process.platform === "darwin")(
    "sees no change when a skill's other file comes down from the cloud",
    async () => {
      await write(skill("video"));
      const file = path.join(rootDir, skill("video", "rules/captions.md"));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, "");
      await fs.truncate(file, 4096);
      // A whole second, which `utimes` sets back exactly.
      const time = new Date("2026-07-27T14:43:03Z");
      await fs.utimes(file, time, time);
      const before = await snapshotSetup();

      await fs.writeFile(file, "x".repeat(4096));
      await fs.utimes(file, time, time);

      expect(setupTouchesBetween(before, await snapshotSetup())).toEqual([]);
    },
  );
});

describe("createSetupNewsPart", () => {
  async function session() {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    (await createSession({ chatId, sessionId }))._unsafeUnwrap();
    // The note the next message carries, written with it as a turn does;
    // the first message's baseline is written after it.
    let first = true;
    const next = async () => {
      const part = await createSetupNewsPart({
        history: (
          await ChatReads.history({ chatId, sessionId })
        )._unsafeUnwrap(),
        createdAt: new Date(),
        messageId: StoreId.newMessageId(),
        sessionId,
      });
      await writeMessage(chatId, sessionId, "user", [part]);
      if (first) {
        first = false;
        await writeBaseline(chatId, sessionId, {
          skills: await currentSkills(),
        });
      }
      return part?.type === "data-setupNews"
        ? { changes: part.data.changes }
        : undefined;
    };
    return { chatId, next, sessionId };
  }

  it("says nothing on a session's first message, then what came or changed since", async () => {
    await write(skill("tidy"));
    await write(skill("stale"));
    const { next } = await session();

    await expect(next()).resolves.toBeUndefined();
    await write(skill("tidy", "run.sh"));
    await fs.rm(path.join(rootDir, SKILLS_FOLDER_NAME, "stale"), {
      recursive: true,
    });
    // Memories have news of their own.
    await write(path.join(MEMORY_FOLDER_NAME, "mornings.md"));

    await expect(next()).resolves.toEqual({
      changes: [{ change: "changed", kind: "skill", name: "tidy" }],
    });
    await expect(next()).resolves.toBeUndefined();
  });

  it("does not repeat what the session's own turn changed", async () => {
    await write(skill("tidy"));
    const { chatId, next, sessionId } = await session();
    await next();

    await write(skill("tidy", "run.sh"));
    await write(skill("brief"));
    const changes = [
      { change: "changed" as const, kind: "skill" as const, name: "tidy" },
    ];
    await writeMessage(chatId, sessionId, "assistant", [
      {
        data: { changes, told: { skills: await skillsToldByTurn(changes) } },
        type: "data-setupChanges",
      },
    ]);

    await expect(next()).resolves.toEqual({
      changes: [{ change: "added", kind: "skill", name: "brief" }],
    });
  });
});
