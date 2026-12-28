import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { createBashEnv } from "./create-bash-env";
import { type WorkspaceServices } from "./workspace-services";

/**
 * A native program's stdout and stderr under `2>&1` arrive in the order it
 * wrote them, as one pipe gives them in bash. The program writes stdout,
 * stderr, stdout with no pause between, so two pipes read at once hand back
 * both stdout lines before the stderr one.
 */
const INTERLEAVED =
  'node -e \'const fs = require("fs"); fs.writeSync(1, "out1\\n"); fs.writeSync(2, "err\\n"); fs.writeSync(1, "out2\\n")\'';

const sessionId = StoreId.newSessionId();
let tmpDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

async function run(command: string) {
  const bash = await createBashEnv({ chatId, services, sessionId });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bash-stderr-order-"));
  const chatRoot = path.join(tmpDir, "chats", "stderr-order");
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
});

afterAll(async () => {
  await removeChatsDir(tmpDir);
});

describe.skipIf(process.platform === "win32")(
  "a native program's output under 2>&1",
  () => {
    it.each([
      `${INTERLEAVED} 2>&1`,
      `${INTERLEAVED} 2>&1 | cat`,
      `${INTERLEAVED} |& cat`,
      `{ ${INTERLEAVED}; } 2>&1`,
      `${INTERLEAVED} > both.txt 2>&1; cat both.txt`,
    ])("keeps write order: %s", async (command) => {
      const result = await run(command);
      expect(result.stdout).toBe("out1\nerr\nout2\n");
      expect(result.stderr).toBe("");
    });

    it("puts an earlier statement's stderr before a later one's stdout", async () => {
      const result = await run(
        `{ node -e 'console.error("first")'; echo second; } 2>&1`,
      );
      expect(result.stdout).toBe("first\nsecond\n");
    });

    it("keeps stderr apart where nothing joins it", async () => {
      const result = await run(INTERLEAVED);
      expect(result.stdout).toBe("out1\nout2\n");
      expect(result.stderr).toBe("err\n");
    });
  },
);
