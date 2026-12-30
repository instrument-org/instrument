import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MountedFolder } from "../schemas/mounted-folder";
import { AbsolutePathSchema, ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import {
  createMockChatConfigForDir,
  knowChat,
} from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { shellPath } from "./workspace-fs-layout";
import { usePlaces } from "../test/helpers/use-places";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Guards the local patch to just-bash's `MountableFs`, carried until the
 * upstream fix (vercel-labs/just-bash#422) is released: a copy from one mount
 * into another finishes around an entry it cannot copy and reports the
 * failures together, rather than ending at the first one. Without the patch,
 * `cp -R` of any folder mount holding a symlink stops at the link with
 * `EPERM: operation not permitted, symlink ...`, everything after it uncopied,
 * and the errno is the one the folders prompt reserves for a macOS
 * denial of the folder.
 */
const model = createMockAIGatewayModel();
const sessionId = StoreId.newSessionId();

let tmpDir: string;
let attachedDir: string;
let chatRoot: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(access: MountedFolder.Access, command: string) {
  const bash = await createBashEnv({
    folders: {
      Docs: {
        access,
        id: MountedFolder.IdSchema.parse("docs-id"),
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
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cp-symlinks-"));
  chatRoot = path.join(tmpDir, "tasks", "test");
  attachedDir = path.join(tmpDir, "Docs");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  await fs.mkdir(path.join(attachedDir, "sub"), { recursive: true });
  await fs.writeFile(path.join(attachedDir, "readme.txt"), "hello docs");
  await fs.writeFile(path.join(attachedDir, "sub", "deep.txt"), "deep");
  await fs.symlink("readme.txt", path.join(attachedDir, "link.txt"));
  await fs.symlink("../readme.txt", path.join(attachedDir, "sub", "up"));
  await fs.writeFile(path.join(attachedDir, "zed.txt"), "zed");
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    {
      model,
    },
  ));
  // The chats folder apart from the work folders, as on a computer.
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(tmpDir, "chats")),
  });
  await fs.mkdir(path.join(tmpDir, "chats", "test"), { recursive: true });
  knowChat(chatId);
});

afterEach(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe.each<MountedFolder.Access>(["read-only", "read-write"])(
  "cp -R of a %s mount holding symlinks",
  (access) => {
    it("copies everything but the links and names them", async () => {
      const result = await run(
        access,
        `cp -R ${shellPath(attachedDir)} work/copy`,
      );

      expect(result.exitCode).toBe(1);
      expect(result.stderr.replaceAll(shellPath(attachedDir), "<docs>"))
        .toMatchInlineSnapshot(`
        "cp: cannot copy '<docs>': copied all but 2 entries: <docs>/link.txt: EPERM: operation not permitted, symlink '/work/copy/link.txt'; <docs>/sub/up: EPERM: operation not permitted, symlink '/work/copy/sub/up'
        "
      `);
      const copied = path.join(chatRoot, "work", "copy");
      await expect(
        fs.readFile(path.join(copied, "readme.txt"), "utf8"),
      ).resolves.toBe("hello docs");
      await expect(
        fs.readFile(path.join(copied, "zed.txt"), "utf8"),
      ).resolves.toBe("zed");
      await expect(
        fs.readFile(path.join(copied, "sub", "deep.txt"), "utf8"),
      ).resolves.toBe("deep");
      await expect(fs.lstat(path.join(copied, "link.txt"))).rejects.toThrow();
      await expect(fs.lstat(path.join(copied, "sub", "up"))).rejects.toThrow();
    });

    it("copies a subtree with no links in it cleanly", async () => {
      await fs.rm(path.join(attachedDir, "sub", "up"));
      const result = await run(
        access,
        `cp -R ${shellPath(attachedDir)}/sub work/sub`,
      );

      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe("");
      await expect(
        fs.readFile(path.join(chatRoot, "work", "sub", "deep.txt"), "utf8"),
      ).resolves.toBe("deep");
    });
  },
);
