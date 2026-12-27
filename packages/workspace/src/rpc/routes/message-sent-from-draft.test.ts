import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatReads } from "../../lib/chat-reads";
import { ChatWrites } from "../../lib/chat-writes";
import { forgetChatFolders } from "../../lib/record-folders";
import { DEVICE_B } from "../../lib/records/test-records";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { type WorkspaceRPCContext } from "../base";
import { message } from "./message";

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} }) as never,
}));

let rootDir: string;

const context: WorkspaceRPCContext = {
  workspaceConfig: getWorkspaceConfig(),
  // The route reads the records alone.
  workspaceRef: {} as WorkspaceRPCContext["workspaceRef"],
};

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "message-from-draft-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

it("says whether the session has a message from the draft", async () => {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt, fromDraft: "draft-1", sessionId },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId,
            },
            text: "Plan the garden beds.",
            type: "text",
          },
        ],
        role: "user",
      },
      id,
    )
  )._unsafeUnwrap();
  const sent = (draftId: string) =>
    call(message.sentFromDraft, { draftId, id, sessionId }, { context });

  expect(await sent("draft-1")).toBe(true);
  expect(await sent("draft-2")).toBe(false);
});

it.each([
  { where: "here" },
  { runOn: { device: DEVICE_B }, where: "on another computer" },
])(
  "starts the turn $where once the draft is marked sent",
  async ({ runOn }) => {
    const sessionId = StoreId.newSessionId();
    const id = await chatFor(sessionId);
    const turns: string[] = [];
    const startedTurns = async () => [
      ...turns,
      ...(await ChatReads.deviceAsks({ chatId: id, sessionId }))
        ._unsafeUnwrap()
        .map(({ ask }) => ask.kind),
    ];
    let startedBeforeMarked: string[] | undefined;
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      // Main marking the draft, slower than the route writes a turn.
      draftSent: async () => {
        for (let look = 0; look < 50; look++) {
          await startedTurns();
        }
        startedBeforeMarked = await startedTurns();
      },
    });

    await call(
      message.create,
      {
        fromDraft: "draft-1",
        id,
        modelURI: AIGatewayModelURI.Schema.parse(
          "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
        ),
        prompt: "Plan the garden beds.",
        ...(runOn ? { runOn } : {}),
      },
      {
        context: {
          workspaceConfig: getWorkspaceConfig(),
          workspaceRef: recordingWorkspace({
            onCall: ({ type }) => turns.push(type),
          }),
        },
      },
    );

    expect(startedBeforeMarked).toEqual([]);
    expect(await startedTurns()).toHaveLength(1);
  },
);
