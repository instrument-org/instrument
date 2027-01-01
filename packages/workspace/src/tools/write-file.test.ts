import { createMemoryAppsConfig } from "../lib/apps/memory-config";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../lib/setup-changes";
import { grantFolder } from "../lib/chat/grants";
import {
  beginTurnFileVersions,
  takeOriginals,
} from "../lib/chat/turn-originals";
import { keptReader } from "../lib/chat/version-records";
import { workDir } from "../lib/work-dir";
import { getWorkspaceSkillsDir } from "../lib/workspace-skills-dir";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../test/helpers/mock-chat-config";
import { resetMockWorkspace } from "../test/helpers/mock-workspace-files";
import { MOCK_WORKSPACE_ROOT } from "../test/helpers/mock-workspace-root";
import { runTool } from "../test/helpers/run-tool";
import { changedFileNote } from "../model-text/notes/changed-file-model-text";
import { shellPath } from "../lib/shell-path";
import { WriteFile } from "./write-file";

const apps = createMemoryAppsConfig();

const model = createMockAIGatewayModel();
const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"), {
  model,
});

/** A folder of the person's own, outside the workspace. */
const docs = path.join(MOCK_WORKSPACE_ROOT, "ext", "Docs");

function makeExecuteArgs(input: { content: string; filePath: string }) {
  return {
    input: { explanation: "test", ...input },
    model,
    signal: AbortSignal.timeout(10_000),
    chatId,
  };
}

describe("WriteFile", () => {
  it("tells a new file from an overwritten one", async () => {
    await resetMockWorkspace({ [workDir(chatId)]: {} });

    const write = async (content: string) => {
      const args = makeExecuteArgs({ content, filePath: "./index.ts" });
      const output = (await runTool(WriteFile, args))._unsafeUnwrap();
      return WriteFile.toModelOutput({
        input: args.input,
        output,
        toolCallId: "test",
      });
    };

    expect([await write("const x = 1;"), await write("const x = 2;")])
      .toMatchInlineSnapshot(`
        [
          {
            "type": "text",
            "value": "Successfully wrote new file ./index.ts",
          },
          {
            "type": "text",
            "value": "Successfully overwrote existing file ./index.ts",
          },
        ]
      `);
    await expect(
      fs.readFile(path.join(workDir(chatId), "index.ts"), "utf8"),
    ).resolves.toBe("const x = 2;");
  });

  // Excel reads a CSV as UTF-8 only when it opens with a byte order mark,
  // which a model rewriting the file does not write.
  it.each([
    ["keeps", "\uFEFFid,name\n", "id,name\n1,Ada\n", "\uFEFFid,name\n1,Ada\n"],
    [
      "writes no second",
      "\uFEFFid,name\n",
      "\uFEFFid,name\n1,Ada\n",
      "\uFEFFid,name\n1,Ada\n",
    ],
    ["adds no", "id,name\n", "id,name\n1,Ada\n", "id,name\n1,Ada\n"],
  ])(
    "%s byte order mark when overwriting a file",
    async (_, before, content, after) => {
      await resetMockWorkspace({
        [workDir(chatId)]: { "people.csv": before },
      });
      await runTool(
        WriteFile,
        makeExecuteArgs({ content, filePath: "./people.csv" }),
      );
      await expect(
        fs.readFile(path.join(workDir(chatId), "people.csv"), "utf8"),
      ).resolves.toBe(after);
    },
  );

  it("writes the chat's own folder by its full path, making the folders it needs", async () => {
    await resetMockWorkspace({ [workDir(chatId)]: {} });

    const result = await runTool(
      WriteFile,
      makeExecuteArgs({
        content: "report",
        filePath: `${workDir(chatId)}/output/report.md`,
      }),
    );
    expect(result._unsafeUnwrap().filePath).toBe("./output/report.md");
    await expect(
      fs.readFile(path.join(workDir(chatId), "output/report.md"), "utf8"),
    ).resolves.toBe("report");
  });

  it("writes into a granted folder by its full path", async () => {
    await resetMockWorkspace({
      [docs]: {},
      [path.join(MOCK_WORKSPACE_DIRS.chats, chatId)]: {},
      [workDir(chatId)]: {},
    });
    await grantFolder({ chatId, path: docs, source: "attached" });

    const result = await runTool(
      WriteFile,
      makeExecuteArgs({
        content: "written by the agent",
        filePath: shellPath(path.join(docs, "report.md")),
      }),
    );

    expect(result._unsafeUnwrap().filePath).toBe(
      shellPath(path.join(docs, "report.md")),
    );
    await expect(
      fs.readFile(path.join(docs, "report.md"), "utf8"),
    ).resolves.toBe("written by the agent");
  });

  it("keeps what it overwrites for the turn's Undo", async () => {
    await resetMockWorkspace({
      [docs]: { "notes.md": "first" },
      [path.join(MOCK_WORKSPACE_DIRS.chats, chatId)]: {},
      [workDir(chatId)]: {},
    });
    await grantFolder({ chatId, path: docs, source: "attached" });
    const sessionId = StoreId.newSessionId();
    beginTurnFileVersions(sessionId, keptReader(chatId));

    await runTool(WriteFile, {
      ...makeExecuteArgs({
        content: "second",
        filePath: shellPath(path.join(docs, "notes.md")),
      }),
      sessionId,
    });

    const [original] = takeOriginals(sessionId).files;
    await expect(fs.readFile(original?.copy ?? "", "utf8")).resolves.toBe(
      "first",
    );
  });

  it("says where it kept a file the chat had not written before", async () => {
    await resetMockWorkspace({
      [docs]: { "notes.md": "first" },
      [path.join(MOCK_WORKSPACE_DIRS.chats, chatId)]: {},
      [workDir(chatId)]: {},
    });
    await grantFolder({ chatId, path: docs, source: "attached" });
    const sessionId = StoreId.newSessionId();
    beginTurnFileVersions(sessionId, keptReader(chatId));

    const written = async () =>
      (
        await runTool(WriteFile, {
          ...makeExecuteArgs({
            content: "second",
            filePath: shellPath(path.join(docs, "notes.md")),
          }),
          sessionId,
        })
      )._unsafeUnwrap();
    const first = await written();
    const again = await written();

    const [original] = takeOriginals(sessionId).files;
    expect(first.changedNote).toBe(
      changedFileNote(
        shellPath(path.join(docs, "notes.md")),
        shellPath(original?.copy ?? ""),
      ),
    );
    expect(again.changedNote).toBeUndefined();
  });

  it("attributes a workspace skill write to the executing session", async () => {
    await resetMockWorkspace({ [getWorkspaceSkillsDir()]: {} });
    const sessionId = StoreId.newSessionId();
    const turn = { id: chatId, sessionId };
    beginSetupChangeTracking(turn);

    const result = await runTool(WriteFile, {
      ...makeExecuteArgs({
        content: "---\ndescription: Brief\n---\n\nBody.\n",
        filePath: `${getWorkspaceSkillsDir()}/brief/SKILL.md`,
      }),
      sessionId,
    });

    expect(result.isOk()).toBe(true);
    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      {
        change: "added",
        kind: "skill",
        name: "brief",
        skill: { description: "Brief" },
      },
    ]);
  });
});
