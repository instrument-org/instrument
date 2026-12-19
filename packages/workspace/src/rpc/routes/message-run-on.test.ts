import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatReads } from "../../lib/chat-reads";
import { chatDir, forgetChatFolders } from "../../lib/record-folders";
import { DEVICE_B, DEVICE_C } from "../../lib/records/test-records";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { type WorkspaceRPCContext } from "../base";
import { message } from "./message";

const reached = vi.hoisted(() => ({ models: 0 }));
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => {
    reached.models += 1;
    return Promise.resolve({ ok: true, value: {} }) as never;
  },
}));

const SONNET = {
  id: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  provider: "anthropic",
};
const THERE_CHOICE = {
  effort: "high",
  model: AIGatewayModelURI.CanonicalIdSchema.parse("claude-sonnet-5-5"),
  provider: "anthropic",
};
const modelURI = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
);

let rootDir: string;
const sent: unknown[] = [];

function context(): WorkspaceRPCContext {
  return {
    workspaceConfig: getWorkspaceConfig(),
    // Only `send` is read, which a send for another computer never calls.
    workspaceRef: {
      send: (event: unknown) => sent.push(event),
    } as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "message-run-on-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
  sent.length = 0;
  reached.models = 0;
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

it("writes the message and asks the other computer, running nothing here", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const notes = path.join(rootDir, "Notes", "plan.md");
  await fs.mkdir(path.dirname(notes), { recursive: true });
  await fs.writeFile(notes, "plan");

  await call(
    message.create,
    {
      files: [
        {
          filename: "plan.md",
          mimeType: "text/markdown",
          path: AbsolutePathSchema.parse(notes),
          size: 4,
        },
      ],
      id: chatId,
      modelChoice: {
        effort: "low",
        model: AIGatewayModelURI.CanonicalIdSchema.parse("claude-sonnet-5-5"),
        provider: "anthropic",
      },
      modelURI,
      prompt: "Read my plan.",
      runOn: { choice: THERE_CHOICE, device: DEVICE_B, model: SONNET },
    },
    { context: context() },
  );

  expect(sent).toEqual([]);
  expect(reached.models).toBe(0);
  const messages = (
    await ChatReads.history({ chatId, sessionId })
  )._unsafeUnwrap().messages;
  expect(messages.map((each) => each.parts.map((part) => part.type))).toEqual([
    ["text", "data-attachments"],
  ]);
  const asks = (
    await ChatReads.deviceAsks({ chatId, sessionId })
  )._unsafeUnwrap();
  expect(asks.map(({ ask, status }) => ({ ...ask.turn, status }))).toEqual([
    {
      // What was chosen for the model there, not this computer's own.
      choice: THERE_CHOICE,
      message: messages[0]?.id,
      model: SONNET,
      status: "pending",
    },
  ]);
  // The copy goes with the chat.
  const copied = messages[0]?.parts.find(
    (part) => part.type === "data-attachments",
  );
  const filePath =
    copied?.type === "data-attachments" ? copied.data.files[0]?.filePath : "";
  await expect(
    fs.access(path.join(chatDir(chatId), filePath ?? "")),
  ).resolves.toBeUndefined();
});

it("refuses a file outside the Instrument folder, writing nothing", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "outside-"));
  const prices = path.join(outside, "prices.csv");
  await fs.writeFile(prices, "a,b");

  await expect(
    call(
      message.create,
      {
        files: [
          {
            filename: "prices.csv",
            mimeType: "text/csv",
            path: AbsolutePathSchema.parse(prices),
            size: 3,
          },
        ],
        id: chatId,
        modelURI,
        prompt: "Compare these.",
        runOn: { device: DEVICE_B, model: SONNET },
      },
      { context: context() },
    ),
  ).rejects.toThrow("Only files in the Instrument folder");

  const ids = await ChatReads.messageIds({ chatId, sessionId });
  expect(ids.isOk() ? ids.value : []).toEqual([]);
  await fs.rm(outside, { force: true, recursive: true });
});

it("refuses a turn here, or on a third computer, while the chat's turn is on another; sends to that one go", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const send = (prompt: string, runOn?: { device: typeof DEVICE_B }) =>
    call(
      message.create,
      { id: chatId, modelURI, prompt, ...(runOn ? { runOn } : {}) },
      { context: context() },
    );
  await send("Sort the receipts.", { device: DEVICE_B });

  await expect(send("And the photos.")).rejects.toThrow(
    "The chat’s turn runs on another computer",
  );
  await expect(send("And the photos.", { device: DEVICE_C })).rejects.toThrow(
    "The chat’s turn runs on another computer",
  );
  await send("And the photos.", { device: DEVICE_B });

  expect(reached.models).toBe(0);
  const asks = (
    await ChatReads.deviceAsks({ chatId, sessionId })
  )._unsafeUnwrap();
  expect(asks.map(({ ask }) => ask.device)).toEqual([DEVICE_B, DEVICE_B]);
});
