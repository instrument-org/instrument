import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type AgentNews, onAgentNews } from "../../lib/agent-news";
import { ChatReads } from "../../lib/chat-reads";
import { setChatModel } from "../../lib/chat-settings";
import { ChatWrites } from "../../lib/chat-writes";
import { draftsUnderWayIn, forgetDraft } from "../../lib/drafts/under-way";
import { forgetChatFolders } from "../../lib/record-folders";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import {
  recordingWorkspace,
  type WorkspaceCall,
} from "../../test/helpers/recording-workspace";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { type WorkspaceRPCContext } from "../base";
import { message } from "./message";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

/** The model each send asked for. */
const asked = vi.hoisted(() => [] as string[]);
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: ({ modelURI }: { modelURI: string }) => {
    asked.push(modelURI);
    return Promise.resolve({ ok: true, value: {} }) as never;
  },
}));

vi.mock(
  import("../../lib/model-access/default-model"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    effectiveDefaultModelURI: () => Promise.resolve(HAIKU),
  }),
);

const SONNET = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-sonnet-5-5?provider=anthropic&providerConfigId=here",
);
const HAIKU = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-haiku-5-5?provider=anthropic&providerConfigId=here",
);

let rootDir: string;

const context: WorkspaceRPCContext = {
  hasStarted: true,
  services: createMockServices({
    models: NO_MODELS,
    personData: {},
    preferences: PERSON_ALLOWS,
    browser,
    tabHost: {},
    apps,
    workspace: {} as WorkspaceRPCContext["workspaceRef"],
  }),
  workspaceConfig: getWorkspaceConfig(),
  // The route reads the records alone.
  workspaceRef: {} as WorkspaceRPCContext["workspaceRef"],
};

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "message-from-draft-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetDraft("draft-1");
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

/** Sends the draft's words into the chat, on a workspace that notes the turns asked of it. */
function sender(id: ChatId, turns: WorkspaceCall[] = []) {
  return {
    send: (more: { modelURI?: AIGatewayModelURI.Type; prompt?: string } = {}) =>
      call(
        message.create,
        {
          fromDraft: "draft-1",
          id,
          modelURI: SONNET,
          prompt: "Plan the garden beds.",
          ...more,
        },
        {
          context: {
            hasStarted: true,
            services: createMockServices({
              models: NO_MODELS,
              personData: {},
              preferences: PERSON_ALLOWS,
              browser,
              tabHost: {},
              apps,
              workspace: recordingWorkspace({
                onCall: (each) => turns.push(each),
              }),
            }),
            workspaceConfig: getWorkspaceConfig(),
            workspaceRef: recordingWorkspace({
              onCall: (each) => turns.push(each),
            }),
          },
        },
      ),
    turns,
  };
}

/** The chat's messages, by who wrote them. */
async function messagesOf(chatId: ChatId, sessionId: StoreId.Session) {
  const history = await ChatReads.history({ chatId, sessionId });
  return history._unsafeUnwrap().messages.map(({ role }) => role);
}

it("tells of a draft's message before its turn starts", async () => {
  const id = await chatFor();
  const { send, turns } = sender(id);
  const turnsAsTold: number[] = [];
  const stop = onAgentNews((news) => {
    if (news.type === "messageWritten") {
      turnsAsTold.push(turns.length);
    }
  });

  await send();

  stop();
  expect(turnsAsTold).toEqual([0]);
  expect(turns.map(({ type }) => type)).toEqual(["addMessage"]);
});

it("makes one message of one draft sent twice", async () => {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  const { send, turns } = sender(id);

  // The second while the first is being written.
  const answers = await Promise.all([send(), send()]);

  expect(answers).toEqual([{ sessionId }, { sessionId }]);
  expect(await messagesOf(id, sessionId)).toEqual(["user"]);
  expect(turns.map(({ type }) => type)).toEqual(["addMessage"]);
});

it("starts the turn of a message a run stored and ended before answering, sent again to the next run", async () => {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  await sender(id).send();
  // What is under way goes with the run.
  forgetDraft("draft-1");

  const { send, turns } = sender(id);
  expect(await send()).toEqual({ sessionId });

  expect(await messagesOf(id, sessionId)).toEqual(["user"]);
  expect(turns).toEqual([
    {
      type: "runTurn",
      value: expect.objectContaining({ id, ifIdle: true, sessionId }),
    },
  ]);
  expect(draftsUnderWayIn(id)).toEqual(["draft-1"]);
});

it("starts nothing for a message already answered, whose draft is done with", async () => {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  await sender(id).send();
  forgetDraft("draft-1");
  const replyId = StoreId.newMessageId();
  const at = { createdAt: new Date(), sessionId };
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: replyId,
        metadata: {
          ...at,
          finishReason: "stop",
          modelId: "test-model",
          providerId: "test-provider",
        },
        parts: [
          {
            metadata: { ...at, id: StoreId.newPartId(), messageId: replyId },
            text: "Two beds, side by side.",
            type: "text",
          },
        ],
        role: "assistant",
      } as SessionMessage.WithParts,
      id,
    )
  )._unsafeUnwrap();
  const news: AgentNews[] = [];
  const stop = onAgentNews((told) => news.push(told));

  const { send, turns } = sender(id);
  expect(await send()).toEqual({ answered: true, sessionId });

  stop();
  expect(await messagesOf(id, sessionId)).toEqual(["user", "assistant"]);
  expect(turns).toEqual([]);
  expect(news).toEqual([
    { chatId: id, draftsAnswered: ["draft-1"], links: [], type: "turnEnded" },
  ]);
  expect(draftsUnderWayIn(id)).toEqual([]);
});

it("sends a draft whose words changed since, though its first message stands", async () => {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  await sender(id).send();
  forgetDraft("draft-1");

  await sender(id).send({ prompt: "Plan the orchard." });

  expect(await messagesOf(id, sessionId)).toEqual(["user", "user"]);
});

it("sends on the chat's own model where none is named, and else on the default", async () => {
  const id = await chatFor();
  await sender(id).send({ modelURI: undefined });
  forgetDraft("draft-1");
  expect(asked.at(-1)).toBe(HAIKU);

  (await setChatModel(id, SONNET))._unsafeUnwrap();
  await sender(id).send({ modelURI: undefined, prompt: "And the orchard." });
  expect(asked.at(-1)).toBe(SONNET);
});
