import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Guards the just-bash patch that lets `touch`, `tee`, `cp` and `mv` fail
 * where the folder they write into does not exist, as in bash. Unpatched, the
 * filesystem made the folder and the command exited 0, so a mistyped path put
 * the file somewhere wrong and nothing told the agent.
 */
let tmpDir: string;
let chatRoot: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({
    chatId,
    services,
    sessionId: StoreId.newSessionId(),
  });
  const { exitCode, stderr, stdout } = await bash.exec(command, {
    signal: AbortSignal.timeout(30_000),
  });
  return { exitCode, stderr, stdout };
}

/** Every file in the chat's folder, the paths spelled with `/`. */
async function files() {
  const entries = await fs.readdir(chatRoot, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(chatRoot, path.join(entry.parentPath, entry.name))
        .replaceAll(path.sep, "/"),
    )
    .toSorted();
}

const START = ["a.txt", "b.txt", "src/s.txt"];

beforeEach(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "missing-folder-")),
  );
  chatRoot = path.join(tmpDir, "chats", "test");
  await fs.mkdir(path.join(chatRoot, "src"), { recursive: true });
  for (const name of START) {
    await fs.writeFile(path.join(chatRoot, name), name);
  }
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
});

afterEach(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

// Each message is what GNU coreutils 9 prints under bash 5.
it.each([
  ["touch no/x", "touch: cannot touch 'no/x': No such file or directory"],
  ["touch a.txt/x", "touch: cannot touch 'a.txt/x': Not a directory"],
  ["echo z | tee no/x", "tee: no/x: No such file or directory"],
  ["echo z | tee -a a.txt/x", "tee: a.txt/x: Not a directory"],
  [
    "cp a.txt no/x",
    "cp: cannot create regular file 'no/x': No such file or directory",
  ],
  ["cp a.txt b.txt/x", "cp: cannot stat 'b.txt/x': Not a directory"],
  [
    "cp -r src no/new",
    "cp: cannot create directory 'no/new': No such file or directory",
  ],
  [
    "mv a.txt no/x",
    "mv: cannot move 'a.txt' to 'no/x': No such file or directory",
  ],
  ["mv a.txt b.txt/x", "mv: cannot stat 'b.txt/x': Not a directory"],
  [
    "mv src no/new",
    "mv: cannot move 'src' to 'no/new': No such file or directory",
  ],
])("fails %s and changes nothing", async (command, message) => {
  expect(await run(command)).toMatchObject({
    exitCode: 1,
    stderr: `${message}\n`,
  });
  expect(await files()).toEqual(START);
  expect(await fs.readdir(chatRoot)).not.toContain("no");
});

it.each(["touch one no/x two", "echo z | tee one no/x two"])(
  "makes the files it can in %s",
  async (command) => {
    expect((await run(command)).exitCode).toBe(1);
    expect(await files()).toEqual([
      "a.txt",
      "b.txt",
      "one",
      "src/s.txt",
      "two",
    ]);
  },
);

it("still makes folders where bash does", async () => {
  const result = await run(
    [
      "mkdir -p p/q",
      "touch p/q/x",
      "echo z | tee p/y > /dev/null",
      "cp a.txt p/a.txt",
      "cp -r src copy",
      "mv copy p/moved",
      "tar -cf t.tar src",
      "tar -xf t.tar -C p",
    ].join(" && "),
  );
  expect(result).toEqual({ exitCode: 0, stderr: "", stdout: "" });
  expect(await files()).toEqual([
    "a.txt",
    "b.txt",
    "p/a.txt",
    "p/moved/s.txt",
    "p/q/x",
    "p/src/s.txt",
    "p/y",
    "src/s.txt",
    "t.tar",
  ]);
});
