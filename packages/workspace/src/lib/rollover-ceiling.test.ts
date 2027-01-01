import fs from "node:fs/promises";
import path from "node:path";

import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { type ModelMessage } from "ai";
import { expect, it, onTestFinished, vi } from "vitest";

import { type AnyAgent } from "../agents/types";
import { ChatIdSchema } from "../schemas/chat-id";
import { SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import { applyContextRollover } from "./apply-context-rollover";
import { setChatProject } from "./chat/chats";
import { createProject } from "./chat/projects";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { ensureChatSession } from "./create-session";
import { memoryDir } from "./memory/store";
import { newMessage } from "./new-message";
import { prepareModelMessages } from "./prepare-model-messages";
import { SESSION_CONTEXT_VERSION } from "./session-baseline";
import { workspacePlaces } from "./workspace-places";

// Each chat is written to disk a turn at a time, which outlasts the default
// 5 s on a slow one, and nothing here waits for an event that could never come.
vi.setConfig({ testTimeout: 30_000 });

/**
 * What crosses a cut has a ceiling that the length of the chat does not move.
 * A window whose carried part grew with every message would come to fill the
 * model by itself, and no later cut could make it smaller.
 */

const builtSession = StoreId.newSessionId();

type Data = Pick<SessionMessagePart.DataPart, "data" | "type">;

function user(text: string, notes: Data[]): SessionMessage.UserWithParts {
  const id = StoreId.newMessageId();
  const metadata = () => ({
    createdAt: new Date(0),
    id: StoreId.newPartId(),
    messageId: id,
    sessionId: builtSession,
  });
  return {
    id,
    metadata: { createdAt: new Date(0), sessionId: builtSession },
    parts: [
      ...(text === ""
        ? []
        : [{ metadata: metadata(), text, type: "text" as const }]),
      ...notes.map(
        (note) =>
          ({ ...note, metadata: metadata() }) as SessionMessagePart.DataPart,
      ),
    ],
    role: "user",
  };
}

/** What the model is sent of `messages`, in characters. */
async function sentCharacters(messages: SessionMessage.WithParts[]) {
  const sent: ModelMessage[] = await SessionMessage.toModelMessages(
    messages,
    TOOLS_FOR_MODEL_OUTPUT,
  );
  return JSON.stringify(sent).length;
}

const cardAnswer = (n: number): Data => ({
  data: {
    answer: { replies: [{ picked: [`Choice ${n} ${"a".repeat(200)}`] }] },
    partId: StoreId.newPartId(),
    questions: [`Question ${n}? ${"q".repeat(200)}`],
  },
  type: "data-questionAnswer",
});

const pickedFiles = (n: number): Data => ({
  data: {
    chosen: Array.from({ length: 5 }, (_, file) => ({
      kind: "file" as const,
      name: `scan-${n}-${file}.png`,
      path: `Scans/${"folder/".repeat(20)}scan-${n}-${file}.png`,
    })),
    screen: "conversation",
  },
  type: "data-viewContext",
});

const CEILING = 60_000;

it.each<[string, (n: number) => SessionMessage.UserWithParts]>([
  ["cards answered", (n) => user("", [cardAnswer(n)])],
  ["files picked with a short message", (n) => user("ok", [pickedFiles(n)])],
])("carries no more of a longer chat: %s", async (_name, message) => {
  const history = Array.from({ length: 1_000 }, (_, n) => message(n));
  const carried = applyContextRollover({
    messages: history,
    replyCharacters: 0,
    rolledOverAfterMessageId: history.at(-1)?.id,
  });

  expect(await sentCharacters(carried)).toBeLessThan(CEILING);
  // The newest are the ones kept.
  expect(carried.at(-1)?.id).toBe(history.at(-1)?.id);
  expect(carried.length).toBeGreaterThan(20);
});

/** Tokens the system prompt and the tools take, which the mock agent has none of. */
const FRONT_TOKENS = 40_000;

const roomy = createMockAIGatewayModel({
  canonicalId: "roomy-model-id",
  contextLength: 1_000_000,
});
const ordinary = createMockAIGatewayModel({
  canonicalId: "ordinary-model-id",
  contextLength: 200_000,
});

const MEMORY_CHARACTERS = 1_900;

/**
 * A chat with the workspace's instructions, a project's and memory all past
 * what their notes hold, answered by a provider that refuses a request over
 * the model's window.
 */
async function fullestChat(name: string) {
  const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name), {
    model: ordinary,
  });
  const root = workspacePlaces().rootDir;
  await writeWorkspaceRecord(root);
  const sessionId = (await ensureChatSession(chatId))._unsafeUnwrap().id;
  const folder = path.join(root, name);
  await fs.mkdir(folder, { recursive: true });
  const rules = "Never change the original scans. ".repeat(10_000);
  await fs.writeFile(path.join(folder, "AGENTS.md"), rules);
  await fs.writeFile(path.join(root, "AGENTS.md"), rules);
  // Written as files, since saving and forgetting them one at a time took
  // longer than the turns do.
  await fs.mkdir(memoryDir(), { recursive: true });
  await Promise.all(
    Array.from({ length: 70 }, (_, n) =>
      fs.writeFile(
        path.join(memoryDir(), `memory-${n}.md`),
        "m".repeat(MEMORY_CHARACTERS),
      ),
    ),
  );
  onTestFinished(async () => {
    await fs.rm(path.join(root, "AGENTS.md"));
    await fs.rm(memoryDir(), { recursive: true });
  });
  const project = await createProject({ folder, name });
  await setChatProject(chatId, project.id);

  const reply = async (
    model: AIGatewayModel.Type,
    outcome: { inputTokens: number; text: string } | "refused",
  ) => {
    const id = StoreId.newMessageId();
    const message: SessionMessage.AssistantWithParts = {
      id,
      metadata: {
        createdAt: new Date(),
        modelId: model.canonicalId,
        providerId: "mock",
        sessionId,
        ...(outcome === "refused"
          ? {
              error: {
                classification: "context-overflow",
                kind: "api-call",
                message: "prompt is too long",
                name: "AI_APICallError",
                url: "https://example.test/v1/messages",
              },
              finishReason: "error",
            }
          : {
              finishReason: "stop",
              usage: {
                inputTokenDetails: {
                  cacheReadTokens: 0,
                  cacheWriteTokens: 0,
                  noCacheTokens: outcome.inputTokens,
                },
                inputTokens: outcome.inputTokens,
                outputTokenDetails: { reasoningTokens: 0, textTokens: 0 },
                outputTokens: 0,
                totalTokens: outcome.inputTokens,
              },
            }),
      },
      parts:
        outcome === "refused"
          ? []
          : [
              {
                metadata: {
                  createdAt: new Date(),
                  id: StoreId.newPartId(),
                  messageId: id,
                  sessionId,
                },
                state: "done",
                text: outcome.text,
                type: "text",
              },
            ],
      role: "assistant",
    };
    (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  };

  /**
   * A message from the person and the turn it starts, which tries once more
   * after a refusal, as the agent does. Whether it was answered.
   */
  const turn = async (model: AIGatewayModel.Type, characters: number) => {
    const written = (
      await newMessage({
        chatId,
        modelURI: model.uri,
        prompt: "Read the next page.",
        services,
        sessionId,
      })
    )._unsafeUnwrap();
    if (!written || !("role" in written)) {
      throw new Error("expected a message");
    }
    (await ChatWrites.saveMessageWithParts(written, chatId))._unsafeUnwrap();
    for (let attempt = 0; attempt < 2; attempt++) {
      const request = (
        await prepareModelMessages({
          agent: bareAgent,
          chatId,
          model,
          services,
          sessionId,
          signal: AbortSignal.timeout(30_000),
        })
      )._unsafeUnwrap();
      const sent = JSON.stringify(request);
      // The chat stands for one whose notes are full, before a cut and after.
      expect(sent).toContain("m".repeat(MEMORY_CHARACTERS));
      expect(
        sent.split("Never change the original scans.").length,
      ).toBeGreaterThan(2_000);
      const inputTokens = FRONT_TOKENS + Math.ceil(sent.length / 4);
      if (inputTokens <= (model.contextLength ?? Infinity)) {
        await reply(model, { inputTokens, text: "w".repeat(characters) });
        return true;
      }
      await reply(model, "refused");
    }
    return false;
  };

  const boundary = async () =>
    (await ChatReads.session({ chatId, sessionId }))._unsafeUnwrap()
      .rolledOverAfterMessageId;

  return { boundary, turn };
}

const bareAgent: AnyAgent = {
  agentTools: {},
  getMessages: ({ sessionId }) => {
    const id = StoreId.newMessageId();
    const createdAt = new Date();
    return Promise.resolve([
      {
        id,
        metadata: {
          agentName: "instrument" as const,
          contextVersion: SESSION_CONTEXT_VERSION,
          createdAt,
          realRole: "system" as const,
          sessionId,
        },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId: id,
              sessionId,
            },
            text: "You are a helpful agent.",
            type: "text" as const,
          },
        ],
        role: "session-context" as const,
      },
    ]);
  },
  getTools: () => Promise.resolve([]),
  name: "instrument",
  onFinish: () => Promise.resolve(),
  onJoin: () => Promise.resolve(),
  onStart: () => Promise.resolve(),
  shouldContinue: () => Promise.resolve(true),
  systemPrompt: () => "You are a helpful agent.",
};

it("answers every message of a long chat with every note at its fullest", async () => {
  const chat = await fullestChat("fullest-long");
  const cuts = new Set<string | undefined>();
  const answered: boolean[] = [];
  for (let n = 0; n < 12; n++) {
    answered.push(await chat.turn(ordinary, 120_000));
    cuts.add(await chat.boundary());
  }

  expect(answered).not.toContain(false);
  // No cut at first, then more than one.
  expect(cuts.size).toBeGreaterThan(2);
});

it("answers on a smaller model after a switch from a larger one", async () => {
  const chat = await fullestChat("fullest-switched");
  for (let n = 0; n < 10; n++) {
    expect(await chat.turn(roomy, 100_000)).toBe(true);
  }
  expect(await chat.boundary()).toBeUndefined();

  // The first request is refused, and the retry goes out after a cut.
  expect(await chat.turn(ordinary, 1_000)).toBe(true);
  expect(await chat.boundary()).toBeDefined();
  expect(await chat.turn(ordinary, 1_000)).toBe(true);
  // The larger model reads the whole chat again.
  expect(await chat.turn(roomy, 1_000)).toBe(true);
});

it("answers on a smaller model after only a few very long replies", async () => {
  const chat = await fullestChat("fullest-short");
  for (let n = 0; n < 2; n++) {
    expect(await chat.turn(roomy, 400_000)).toBe(true);
  }

  expect(await chat.turn(ordinary, 1_000)).toBe(true);
  expect(await chat.turn(ordinary, 1_000)).toBe(true);
});
