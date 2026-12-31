import { beforeEach, describe, expect, it } from "vitest";

import { instrumentAgent } from "../agents/instrument";
import { type AnyAgent } from "../agents/types";
import { ChatIdSchema, type ChatId } from "../schemas/chat-id";
import { RelativePathSchema } from "../schemas/paths";
import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { ChatWrites } from "./chat-writes";
import { contextBreakdown, contextText } from "./context-breakdown";
import { prepareModelMessages } from "./prepare-model-messages";
import { SESSION_CONTEXT_VERSION } from "./session-baseline";
import { contextLimit } from "./tool-result-clearing";
import { type WorkspaceServices } from "./workspace-services";
import { createMockServices } from "../test/helpers/mock-services";

const model = createMockAIGatewayModel({ author: "anthropic" });
const smallWindowModel = createMockAIGatewayModel({ contextLength: 1000 });

const SYSTEM_PROMPT = "You are a helpful agent. ".repeat(40);
const CONTEXT_TEXT = "The apps, skills and folders this chat has. ".repeat(20);
const MEMORY_TEXT = "The person keeps bees and sells honey on Saturdays.";

describe("contextBreakdown", () => {
  let chatId: ChatId;
  let services: WorkspaceServices;
  let sessionId: StoreId.Session;
  let agent: AnyAgent;

  function metadataOf(messageId: StoreId.Message) {
    return {
      createdAt: new Date(),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    };
  }

  function contextMessage(
    text: string,
    realRole: "system" | "user",
  ): SessionMessage.ContextWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        agentName: "instrument",
        contextVersion: SESSION_CONTEXT_VERSION,
        createdAt: new Date(),
        realRole,
        sessionId,
      },
      parts: [{ metadata: metadataOf(id), text, type: "text" }],
      role: "session-context",
    };
  }

  function userMessage(
    text: string,
    { memory = false } = {},
  ): SessionMessage.UserWithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: { createdAt: new Date(), sessionId },
      parts: [
        { metadata: metadataOf(id), state: "done", text, type: "text" },
        ...(memory
          ? [
              {
                data: {
                  forgotten: [],
                  memories: [{ at: 0, name: "bees", text: MEMORY_TEXT }],
                  more: 0,
                  sentAt: 0,
                  tells: "whole" as const,
                  told: { bees: "digest" },
                },
                metadata: metadataOf(id),
                type: "data-memory" as const,
              },
            ]
          : []),
      ],
      role: "user",
    };
  }

  function reply(text: string, inputTokens?: number) {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        createdAt: new Date(),
        finishReason: "stop",
        modelId: model.canonicalId,
        providerId: "mock-provider-id",
        sessionId,
        ...(inputTokens !== undefined && {
          usage: {
            inputTokenDetails: {
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              noCacheTokens: inputTokens,
            },
            inputTokens,
            outputTokenDetails: { reasoningTokens: 0, textTokens: 0 },
            outputTokens: 0,
            totalTokens: inputTokens,
          },
        }),
      },
      parts: [{ metadata: metadataOf(id), state: "done", text, type: "text" }],
      role: "assistant",
    } satisfies SessionMessage.AssistantWithParts;
  }

  /** A step that read `file` and got `content` back. */
  function readStep(file: string, content: string) {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        createdAt: new Date(),
        finishReason: "tool-calls",
        modelId: model.canonicalId,
        providerId: "mock-provider-id",
        sessionId,
      },
      parts: [
        SessionMessagePart.coerce({
          input: { filePath: `./notes/${file}` },
          metadata: { ...metadataOf(id), endedAt: new Date() },
          output: {
            content,
            displayedLines: 1,
            filePath: RelativePathSchema.parse(`./notes/${file}`),
            hasMoreLines: false,
            modifiedAt: 1_234_567_890,
            offset: 1,
            state: "exists",
            totalLines: 1,
            truncatedByBytes: false,
          },
          state: "output-available",
          toolCallId: StoreId.ToolCallSchema.parse(`call_${file}`),
          type: "tool-read_file",
        }),
      ],
      role: "assistant",
    } satisfies SessionMessage.AssistantWithParts;
  }

  async function save(message: SessionMessage.WithParts) {
    (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  }

  function breakdown(asked = model) {
    return contextBreakdown({
      agent,
      chatId,
      model: asked,
      services,
      sessionId,
      signal: AbortSignal.timeout(30_000),
    });
  }

  beforeEach(async () => {
    sessionId = StoreId.newSessionId();
    ({ chatId, services } = createMockChatConfig(
      ChatIdSchema.parse("breakdown"),
      {
        model,
      },
    ));
    const baseline = [
      contextMessage(SYSTEM_PROMPT, "system"),
      contextMessage(CONTEXT_TEXT, "user"),
    ];
    agent = {
      agentTools: {},
      getMessages: () => Promise.resolve(baseline),
      getTools: () => instrumentAgent.getTools(),
      name: "instrument",
      onFinish: () => Promise.resolve(),
      onJoin: () => Promise.resolve(),
      onStart: () => Promise.resolve(),
      shouldContinue: () => Promise.resolve(true),
      systemPrompt: () => SYSTEM_PROMPT,
    };
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
  });

  it("divides the reported total among the parts of the next request", async () => {
    await save(userMessage("Sort out the hive notes", { memory: true }));
    await save(readStep("small.md", "a short note"));
    await save(readStep("large.md", "frames and brood ".repeat(400)));
    await save(reply("Done, the notes are sorted.", 50_000));
    await save(userMessage("Now the honey prices"));
    await save({
      ...reply("Prices are listed.", 60_000),
      // A router reports the model it picked by id alone.
      metadata: {
        ...reply("", 60_000).metadata,
        modelIdServed: "anthropic/claude-haiku-5.5",
      },
    });

    const result = await breakdown();
    const tokens = Object.fromEntries(
      (result.parts ?? []).map(({ kind, tokens: count }) => [kind, count]),
    );

    expect(result.inputTokens).toBe(60_000);
    expect(result.modelName).toBe("Claude Haiku 5.5");
    expect(
      (result.parts ?? []).reduce((sum, part) => sum + part.tokens, 0),
    ).toBe(60_000);
    // Every part is there but images, which the chat has none of.
    expect(
      Object.entries(tokens)
        .filter(([, count]) => count === 0)
        .map(([kind]) => kind),
    ).toEqual(["images"]);
    expect(result.toolResults.map(({ about }) => about)).toEqual([
      "large.md",
      "small.md",
    ]);
    expect(result.toolResults[0]?.toolName).toBe("read_file");
    expect(result.turns.map(({ label }) => label)).toEqual([
      "Sort out the hive notes",
      "Now the honey prices",
    ]);
    expect(result.next).toBeUndefined();
    expect(result.rollover).toBeUndefined();
    expect(result.replies.map(({ inputTokens }) => inputTokens)).toEqual([
      50_000, 60_000,
    ]);
  });

  it("reads one piece of the request's text when asked", async () => {
    await save(userMessage("Sort out the hive notes"));
    await save(readStep("small.md", "a short note"));
    await save(readStep("large.md", "frames and brood ".repeat(400)));
    await save(reply("Done.", 50_000));
    const { toolResults } = await breakdown();
    const read = (target: Parameters<typeof contextText>[0]["target"]) =>
      contextText({
        agent,
        chatId,
        model,
        services: createMockServices(),
        sessionId,
        signal: AbortSignal.timeout(30_000),
        target,
      });

    expect(
      (await read({ callId: toolResults[0]?.callId ?? "", kind: "toolResult" }))
        ?.text,
    ).toContain("frames and brood");
    const small = await read({
      callId: toolResults[1]?.callId ?? "",
      kind: "toolResult",
    });
    expect(small?.text).toContain("a short note");
    expect(small?.text).not.toContain("frames and brood");
    expect((await read({ kind: "instructions" }))?.text).toBe(SYSTEM_PROMPT);
    expect((await read({ kind: "setup" }))?.text).toBe(CONTEXT_TEXT);
  });

  it("names a turn the app started by its note's first line", async () => {
    await save(userMessage("Sort out the hive notes"));
    await save(reply("Done.", 40_000));
    const id = StoreId.newMessageId();
    await save({
      id,
      metadata: { createdAt: new Date(), sessionId },
      parts: [
        {
          data: { computer: "Windows (win32 10.0.26200)", platform: "win32" },
          metadata: metadataOf(id),
          type: "data-environmentChange",
        },
      ],
      role: "user",
    });
    await save(reply("Noted.", 41_000));

    const { turns } = await breakdown();

    expect(turns).toHaveLength(2);
    expect(turns[1]?.label).toBeUndefined();
    expect(turns[1]?.note).toMatch(/^These facts about the computer/);
  });

  it("estimates the total where no reply reported a count", async () => {
    await save(userMessage("Sort out the hive notes"));
    await save(reply("Done."));

    const result = await breakdown();

    expect(result.estimated).toBe(true);
    expect(result.inputTokens).toBeGreaterThan(0);
    expect(result.inputTokens).toBe(
      result.parts?.reduce((sum, part) => sum + part.tokens, 0),
    );
  });

  it("says the next message leaves older replies out rather than building it", async () => {
    await save(userMessage("First question"));
    for (let index = 0; index < 4; index++) {
      await save(reply(`turn ${index}`, 900));
    }

    const result = await breakdown(smallWindowModel);

    expect(result).toMatchObject({ inputTokens: 900, next: "rollover" });
    expect(result.parts).toBeUndefined();
  });

  it("says how many earlier messages the rollover in force left out", async () => {
    await save(userMessage("First question"));
    for (let index = 0; index < 4; index++) {
      await save(reply(`turn ${index}`, 900));
    }
    (
      await prepareModelMessages({
        agent,
        chatId,
        model: smallWindowModel,
        services,
        sessionId,
        signal: AbortSignal.timeout(30_000),
      })
    )._unsafeUnwrap();

    const result = await breakdown(smallWindowModel);

    expect(result.rollover).toMatchObject({
      droppedMessages: 4,
      retainedUserMessages: 1,
    });
    expect(result.rollover?.at).toBeInstanceOf(Date);
  });
});

describe("contextLimit", () => {
  const priced = (contextLength: number | undefined, step: number) => ({
    ...createMockAIGatewayModel({ contextLength }),
    pricing: { higherPriceFromPromptTokens: step, input: 0.1, output: 0.5 },
  });

  it.each([
    [
      "the price step under the window",
      priced(1_000_000, 100_000),
      { reason: "priceStep", tokens: 85_000, window: 1_000_000 },
    ],
    [
      "the window less the reply's reserve",
      createMockAIGatewayModel({ contextLength: 200_000 }),
      { reason: "replyReserve", replyReserve: 32_000, tokens: 142_800 },
    ],
    [
      "the provider's working limit",
      {
        ...createMockAIGatewayModel({ contextLength: 1_000_000 }),
        autoCompactTokenLimit: 400_000,
      },
      { reason: "workingLimit", tokens: 340_000, workingLimit: 400_000 },
    ],
  ])("makes room at 85%% of %s", (_name, asked, expected) => {
    expect(contextLimit(asked)).toMatchObject(expected);
  });

  it("names no limit for a model with neither a window nor a price step", () => {
    expect(contextLimit(createMockAIGatewayModel())).toBeUndefined();
  });
});
