import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { MountedFolder } from "../schemas/mounted-folder";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { shellPath } from "./workspace-fs-layout";
import { type WorkspaceServices } from "./workspace-services";

/**
 * A folder granted at a name that leads through a link (`/var/folders/...`
 * is `/private/var/folders/...` on a Mac) is written at either name: the
 * one `realpath` and `pwd -P` print is the one a script hands back.
 */
let base: string;
let chatId: ChatId;
let services: WorkspaceServices;

beforeEach(async () => {
  base = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "linked-grant-")),
  );
  await fs.mkdir(path.join(base, "real", "Documents"), { recursive: true });
  await fs.symlink(path.join(base, "real"), path.join(base, "link"));
  const chatRoot = path.join(base, "tasks", "test");
  await fs.mkdir(chatRoot, { recursive: true });
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
    {
      model: createMockAIGatewayModel(),
    },
  ));
});

afterEach(async () => {
  await fs.rm(base, { force: true, recursive: true });
});

describe.skipIf(process.platform === "win32")(
  "a folder granted through a link",
  () => {
    it("is written where it really is", async () => {
      const bash = await createBashEnv({
        folders: {
          Documents: {
            access: "read-write",
            id: MountedFolder.IdSchema.parse("documents-id"),
            path: ChatDirSchema.parse(path.join(base, "link", "Documents")),
          },
        },
        services,
        sessionId: StoreId.newSessionId(),
        chatId,
      });
      const real = shellPath(path.join(base, "real", "Documents"));

      const result = await bash.exec(`echo hi > '${real}/a.txt'`, {
        signal: AbortSignal.timeout(30_000),
      });

      expect({ exitCode: result.exitCode, stderr: result.stderr }).toEqual({
        exitCode: 0,
        stderr: "",
      });
      expect(
        await fs.readFile(
          path.join(base, "real", "Documents", "a.txt"),
          "utf8",
        ),
      ).toBe("hi\n");
    });
  },
);
