import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema, ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { usePlaces } from "../test/helpers/use-places";
import { createBashEnv } from "./create-bash-env";
import { seatbeltAvailable } from "./native-sandbox";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Other apps' files show their names while they ask first. `find` and
 * `rg --files` start there without a card, and the sandbox they run in
 * refuses what would open, change or run into macOS's own prompt. `find` is
 * the one Studio's postinstall vendors; a checkout without it skips these.
 */
const UUTILS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../apps/studio/resources/uutils",
);

let tmpDir: string;
let app: string;
let file: string;
let chatId: ChatId;
let services: WorkspaceServices;

const library = (...names: string[]) => path.join(tmpDir, "Library", ...names);

beforeAll(async () => {
  tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "app-files-names-")),
  );
  vi.spyOn(os, "homedir").mockReturnValue(tmpDir);
  app = library("Application Support", "Foo");
  file = path.join(app, "state.json");
  for (const folder of [
    app,
    library("Photos", "Libraries"),
    library("Mobile Documents", "iCloud~com~foo"),
  ]) {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, "state.json"), "contents\n");
  }
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(path.join(tmpDir, "chat")),
  ));
  usePlaces({
    nativeSandbox: true,
    uutilsDir: AbsolutePathSchema.parse(UUTILS_DIR),
  });
});

afterAll(async () => {
  vi.restoreAllMocks();
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.runIf(
  seatbeltAvailable() && existsSync(path.join(UUTILS_DIR, "find")),
)("names in another app's folder", () => {
  async function run(command: string) {
    const bash = await createBashEnv({
      chatId,
      role: "chat",
      services,
      sessionId: StoreId.newSessionId(),
    });
    return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
  }

  it.each(["find", "rg --files"])("%s lists them", async (command) => {
    const result = await run(`${command} '${app}'`);

    expect(result.stdout).toContain(file);
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });

  it.each([
    ["a search of what is in them", () => `rg contents '${app}'`],
    ["a program find starts", () => `find '${app}' -type f -exec cat {} +`],
    ["a delete", () => `find '${app}' -type f -delete`],
  ])("refuses %s", async (_what, command) => {
    const result = await run(command());

    expect(result.stdout).not.toContain("contents");
    expect(result.stderr).toMatch(/not permitted|Permission denied/);
    expect(await fs.readFile(file, "utf8")).toBe("contents\n");
  });

  // macOS puts its own prompt up over a program that opens either.
  it.each([
    ["Photos", () => library("Photos")],
    ["an iCloud app folder", () => library("Mobile Documents")],
    ["a folder above one", () => library()],
  ])("asks before a walk of %s", async (_what, folder) => {
    const result = await run(`find '${folder()}'`);

    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Permission denied");
  });

  it.each(["find", "ls -R"])(
    "keeps %s from the home folder out of both",
    async (command) => {
      const result = await run(`${command} '${tmpDir}'`);

      expect(result.stdout).toContain(app);
      expect(result.stdout).not.toContain("Libraries");
      expect(result.stdout).not.toContain("iCloud~com~foo");
    },
  );

  // The shell's own ls has a card in the chat while macOS asks.
  it("lists iCloud's app folders for an ls that names them", async () => {
    const folder = library("Mobile Documents");
    const result = await run(`ls '${folder}' '${folder}/iCloud~com~foo'`);

    expect(result.stdout).toContain("iCloud~com~foo");
    expect(result.stdout).toContain("state.json");
    expect(result.stderr).toBe("");
  });
});
