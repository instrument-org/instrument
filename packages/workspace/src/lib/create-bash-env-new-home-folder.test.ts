import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import {
  AbsolutePathSchema,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { folderReach } from "./chat/folder-reach";
import { chatGrants } from "./chat/grants";
import { outputFolderPath } from "./chat/output-folder";
import { createBashEnv } from "./create-bash-env";
import { updatePermissionSettings } from "./permissions/rules";
import { shellPath } from "./shell-path";
import { usePlaces } from "../test/helpers/use-places";
import { type WorkspaceServices } from "./workspace-services";

/**
 * A new folder directly in the home folder is made with no card and opened
 * to the chat that made it, while everything the person has there still asks.
 */
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let home: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    folders: await folderReach(chatId),
    services,
    sessionId,
  });
  const result = await bash.exec(command, {
    signal: AbortSignal.timeout(30_000),
  });
  return {
    exitCode: result.exitCode,
    said: `${result.stdout}${result.stderr}`.replaceAll(shellPath(home), "~"),
  };
}

const granted = async () =>
  (await chatGrants(chatId)).map(({ path: folder, source }) => ({
    folder: path.relative(home, folder),
    source,
  }));

/** What is in the home folder, less the app's own output folder and the cache folder it makes. */
const inHome = async () =>
  (await fs.readdir(home))
    .filter(
      (name) => name !== path.basename(outputFolderPath()) && name !== ".cache",
    )
    .toSorted();

beforeEach(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "new-home-folder-")),
  );
  home = path.join(tmpDir, "home");
  await fs.mkdir(path.join(home, "code"), { recursive: true });
  vi.stubEnv("HOME", home);
  // Where Windows reads the home folder from.
  vi.stubEnv("USERPROFILE", home);
  const chatRoot = path.join(tmpDir, "chats", "test");
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  // The grants are kept in the workspace's machine folder, which the mock
  // chats share across test files.
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(path.join(tmpDir, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(tmpDir, "machine")),
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { force: true, recursive: true });
});

it("makes a new folder and opens it to the chat, for the rest of the line and after it", async () => {
  // The program in the middle is held by the system's own sandbox, where
  // there is one, which was closed to the folder as the line began.
  const first = await run(
    `echo before | node -e "process.stdin.resume()" && mkdir ~/bakery-site && echo hi > ~/bakery-site/a.txt && cd ~/bakery-site && node -e "require('fs').writeFileSync('b.txt', 'made')"`,
  );
  expect(first).toEqual({ exitCode: 0, said: "" });
  expect(await granted()).toEqual([{ folder: "bakery-site", source: "made" }]);

  const second = await run("cat ~/bakery-site/b.txt && rm ~/bakery-site/a.txt");
  expect(second).toEqual({ exitCode: 0, said: "made" });
});

it("makes the folders on the way with -p, opening the first", async () => {
  const result = await run(
    "mkdir -p ~/bakery-site/images/raw && echo hi > ~/bakery-site/index.html",
  );
  expect(result).toEqual({ exitCode: 0, said: "" });
  expect(await granted()).toEqual([{ folder: "bakery-site", source: "made" }]);
});

it("makes one in a home folder on a drive that asks first", async () => {
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      {
        addedAt: new Date(),
        level: "ask",
        path: AbsolutePathSchema.parse(tmpDir),
      },
    ],
  }));
  const result = await run(
    `mkdir ~/bakery-site && cd ~/bakery-site && node -e "require('fs').writeFileSync('b.txt', 'made')" && cat b.txt`,
  );
  expect(result).toEqual({ exitCode: 0, said: "made" });
});

it("starts a repository in a new folder", async () => {
  const result = await run(
    "git init -q ~/bakery-site && echo hi > ~/bakery-site/a.txt",
  );
  expect(result.exitCode).toBe(0);
  expect(await granted()).toEqual([{ folder: "bakery-site", source: "made" }]);
  expect(await inHome()).toEqual(["bakery-site", "code"]);
});

it("leaves no folder behind a clone that failed", async () => {
  const result = await run(`git clone "$PWD/no-such-repository" ~/bakery-site`);
  expect(result.exitCode).not.toBe(0);
  expect(await inHome()).toEqual(["code"]);
});

it.each([
  { command: "mkdir ~/.tool", what: "a hidden name" },
  { command: "mkdir ~/Desktop", what: "a place the rules name" },
  { command: "mkdir -p ~/code/new", what: "a folder the person has" },
  { command: "mkdir ~/bakery-site/images", what: "a missing parent" },
  { command: "echo hi > ~/notes.txt", what: "a loose file" },
  { command: "cp -r ~/code ~/code-2", what: "a copy" },
])("refuses $what: $command", async ({ command }) => {
  const result = await run(command);
  expect(result.exitCode).not.toBe(0);
  expect(await inHome()).toEqual(["code"]);
  expect(await fs.readdir(path.join(home, "code"))).toEqual([]);
  expect(await granted()).toEqual([]);
});

it.skipIf(process.platform === "win32")(
  "leaves a name the person linked elsewhere alone",
  async () => {
    await fs.symlink(path.join(tmpDir, "unplugged"), path.join(home, "disk"));
    const result = await run("mkdir -p ~/disk/new");
    expect(result.exitCode).not.toBe(0);
    expect(await granted()).toEqual([]);
  },
);

it("says how to make the folder where a write runs ahead of it", async () => {
  const result = await run("echo hi > ~/notes.txt; echo hi > ~/.tool");
  expect(result.said).toMatchInlineSnapshot(`
    "bash: ~/notes.txt: Permission denied
    bash: ~/.tool: Permission denied
    "~/notes.txt" does not exist, so no card can ask for it. List "~" to check the name. For something new, make a folder in "~" with \`mkdir\`, which needs no yes, and work in it.
    "~/.tool" does not exist, so no card can ask for it. List "~" to check the name. Nothing new can go there: work in your work folder or in a folder the person already has.
    "
  `);
});
