import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { MountedFolder } from "../schemas/mounted-folder";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { useSystemTemp } from "../test/helpers/system-temp";
import { changedFileNote } from "../model-text/notes/changed-file-model-text";
import { beginTurnFileVersions, takeOriginals } from "./chat/turn-originals";
import { keptReader } from "./chat/version-records";
import { createBashEnv } from "./create-bash-env";
import { withTurnContext } from "./turn-context";
import { workDir } from "./work-dir";
import { shellPath } from "./workspace-fs-layout";
import { usePlaces } from "../test/helpers/use-places";
import { type WorkspaceServices } from "./workspace-services";

/**
 * What the shell's own commands replace, kept for the turn's Undo by the
 * filesystem they write through (`original-keeping-fs.ts`).
 */
let tmpDir: string;
/** A folder the person granted the chat, where its writes keep originals. */
let docs: string;
let restoreTemp: () => void;
let chatId: ChatId;
let services: WorkspaceServices;
let notes: string;
let sessionId: StoreId.Session;

async function run(command: string) {
  const turn = { id: chatId, sessionId };
  const bash = await createBashEnv({
    chatId,
    folders: {
      docs: {
        access: "read-write",
        id: MountedFolder.IdSchema.parse("docs"),
        path: AbsolutePathSchema.parse(docs),
      },
    },
    services,
    sessionId,
  });
  return withTurnContext(turn, () =>
    bash.exec(command, { signal: AbortSignal.timeout(30_000) }),
  );
}

/** Each original the turn kept, by its file's name, with what its copy holds. */
async function kept() {
  return Promise.all(
    takeOriginals(sessionId).files.map(async ({ copy, path: name }) => [
      name,
      await fs.readFile(copy ?? "", "utf8"),
    ]),
  );
}

beforeAll(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "bash-originals-")),
  );
  const chatRoot = path.join(tmpDir, "chats", "originals");
  docs = path.join(tmpDir, "docs");
  await fs.mkdir(chatRoot, { recursive: true });
  await fs.mkdir(docs);
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(tmpDir),
  });
  // Where `sed -i` edits copies of its files.
  restoreTemp = await useSystemTemp(path.join(tmpDir, "system-temp"));
  notes = shellPath(path.join(docs, "notes.md"));
});

beforeEach(async () => {
  sessionId = StoreId.newSessionId();
  await fs.writeFile(path.join(docs, "notes.md"), "first\n");
});

afterAll(async () => {
  restoreTemp();
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe("originals the shell's commands keep", () => {
  it("keeps what sed -i and >> replace, once per file, and says so once", async () => {
    beginTurnFileVersions(sessionId, keptReader(chatId));
    const { stderr } = await run(
      `sed -i 's/first/second/' ${notes} && echo third >> ${notes}`,
    );
    const { files } = takeOriginals(sessionId);
    expect(files.map((file) => file.path)).toEqual(["notes.md"]);
    const copy = files[0]?.copy ?? "";
    await expect(fs.readFile(copy, "utf8")).resolves.toBe("first\n");
    expect(stderr).toBe(`${changedFileNote(notes, shellPath(copy))}\n`);
    await expect(
      fs.readFile(path.join(docs, "notes.md"), "utf8"),
    ).resolves.toBe("second\nthird\n");
  });

  it.runIf(process.platform === "darwin")(
    "keeps one original for a file written by each spelling of its accents",
    async () => {
      beginTurnFileVersions(sessionId, keptReader(chatId));
      await fs.writeFile(path.join(docs, "cafe\u0301.md"), "first\n");
      await run(`echo second > '${shellPath(docs)}/caf\u00E9.md'`);
      await run(`echo third > '${shellPath(docs)}/cafe\u0301.md'`);
      expect(await kept()).toEqual([["cafe\u0301.md", "first\n"]]);
    },
  );

  it("says nothing of a file the chat recorded making", async () => {
    beginTurnFileVersions(sessionId, async (file, folder) => ({
      ...(await keptReader(chatId)(file, folder)),
      made: true,
    }));
    const { stderr } = await run(`echo over > ${notes}`);
    expect(takeOriginals(sessionId).files).toHaveLength(1);
    expect(stderr).toBe("");
  });

  it("keeps nothing for a file the turn made, or one in the work folder", async () => {
    beginTurnFileVersions(sessionId, keptReader(chatId));
    await fs.mkdir(workDir(chatId), { recursive: true });
    await fs.writeFile(path.join(workDir(chatId), "draft.md"), "draft\n");
    const fresh = shellPath(path.join(docs, "new.md"));
    const made = await run(`echo new > ${fresh} && echo over > draft.md`);
    // A later command of the same turn, so its shell has never seen the file.
    const added = await run(`echo more >> ${fresh}`);
    expect([made.stderr, added.stderr]).toEqual(["", ""]);
    expect(takeOriginals(sessionId)).toEqual({
      files: [],
      made: [path.join(docs, "new.md")],
    });
  });

  it("stops at a turn's most originals", async () => {
    const many = path.join(docs, "many");
    await fs.mkdir(many, { recursive: true });
    await Promise.all(
      Array.from({ length: 102 }, (_, index) =>
        fs.writeFile(
          path.join(many, `${String(index)}.md`),
          `${String(index)}\n`,
        ),
      ),
    );
    beginTurnFileVersions(sessionId, keptReader(chatId));
    await run(`for f in ${shellPath(many)}/*.md; do echo over > "$f"; done`);
    expect(takeOriginals(sessionId).files).toHaveLength(100);
  });

  it("keeps nothing outside a turn", async () => {
    await run(`echo over > ${notes}`);
    await expect(kept()).resolves.toEqual([]);
  });
});
