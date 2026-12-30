import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MountedFolder } from "../schemas/mounted-folder";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { shellPath } from "./workspace-fs-layout";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Guards the local patch to just-bash's `find`, carried until the upstream
 * fix (vercel-labs/just-bash#414) is released: a directory it cannot read is
 * reported and skipped rather than ending the whole search. Without the patch,
 * every recursive `find` over an attached home folder returns nothing, since
 * every macOS home holds one such directory.
 *
 * Runs against a real directory with its mode cleared, which root can read
 * regardless, so it is skipped there rather than failing for the wrong reason.
 */
const asRoot = process.getuid?.() === 0;
// Windows keeps no mode bits to clear.
const noMode = asRoot || process.platform === "win32";

const model = createMockAIGatewayModel();
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let attachedDir: string;
let lockedDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({
    folders: {
      Home: {
        access: "read-only",
        id: MountedFolder.IdSchema.parse("home-id"),
        path: ChatDirSchema.parse(attachedDir),
      },
    },
    services,
    sessionId,
    chatId,
  });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "find-unreadable-"));
  const chatRoot = path.join(tmpDir, "tasks", "test");
  attachedDir = path.join(tmpDir, "Home");
  lockedDir = path.join(attachedDir, ".Trash");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  await fs.mkdir(path.join(attachedDir, "Documents"), { recursive: true });
  await fs.mkdir(lockedDir, { recursive: true });
  await fs.writeFile(path.join(lockedDir, "old.md"), "gone\n");
  await fs.writeFile(
    path.join(attachedDir, "Documents", "notes.md"),
    "# notes\n",
  );
  // oxlint-disable-next-line studio/no-chmod-denial-on-windows -- the one describe here skips on Windows (noMode).
  await fs.chmod(lockedDir, 0o000);
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    {
      model,
    },
  ));
});

afterEach(async () => {
  await fs.chmod(lockedDir, 0o700);
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.skipIf(noMode)("find over an unreadable directory in a mount", () => {
  it("reports the directory and keeps going", async () => {
    const result = await run(`find ${attachedDir} -name '*.md'`);

    expect(result.stdout).toBe(`${attachedDir}/Documents/notes.md\n`);
    expect(result.stderr).toBe(
      `find: ${attachedDir}/.Trash: Permission denied\n`,
    );
    expect(result.exitCode).toBe(1);
  });

  it("keeps the results reachable through a pipeline", async () => {
    const result = await run(
      `find ${attachedDir} -name '*.md' 2>/dev/null | head -1`,
    );

    expect(result.stdout).toBe(`${attachedDir}/Documents/notes.md\n`);
    expect(result.exitCode).toBe(0);
  });
});

// Guards the patch part pinned to vercel-labs/just-bash#555: `-newermt` and
// `-mmin` are what a model reaches for first when asked about recent files,
// and without them `find ... -newermt <date> | head` reads as an empty search.
describe.skipIf(asRoot)("find's time predicates", () => {
  it("finds what changed after a date, and in the last minutes", async () => {
    const notes = path.join(attachedDir, "Documents", "notes.md");
    const old = path.join(attachedDir, "Documents", "old.md");
    await fs.writeFile(old, "old\n");
    await fs.utimes(old, new Date(2026, 0, 1), new Date(2026, 0, 1));
    await fs.utimes(notes, new Date(), new Date());

    const documents = `${shellPath(attachedDir)}/Documents`;
    const since = await run(
      `find ${documents} -name '*.md' -newermt 2026-06-01`,
    );
    const recent = await run(`find ${documents} -name '*.md' -mmin -5`);

    expect(since.stdout).toBe(`${documents}/notes.md\n`);
    expect(recent.stdout).toBe(`${documents}/notes.md\n`);
  });
});
