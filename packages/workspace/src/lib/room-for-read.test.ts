import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { withTestRecords } from "../test/helpers/with-test-records";
import { ChatWrites } from "./chat-writes";
import { createSession } from "./create-session";
import { roomForRead } from "./room-for-read";

withTestRecords();

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const WANTED = 52_000;

const modelWith = (model: { canonicalId: string; contextLength?: number }) =>
  createMockAIGatewayModel(model);

/** A chat whose newest reply answered a request of `inputTokens`. */
async function chatOf(
  inputTokens: number | undefined,
  modelId: string,
  images = 0,
) {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  (await createSession({ chatId, sessionId }))._unsafeUnwrap();
  const messageId = StoreId.newMessageId();
  const createdAt = new Date();
  const message: SessionMessage.WithParts = {
    id: messageId,
    metadata: {
      createdAt,
      finishReason: "tool-calls",
      modelId:
        modelId as SessionMessage.AssistantWithParts["metadata"]["modelId"],
      providerId: "openai",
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
    parts: Array.from({ length: images }, (_, index) =>
      SessionMessagePart.coerce({
        input: { activity: "", explanation: "", filePath: "/a.png" },
        metadata: {
          createdAt,
          endedAt: createdAt,
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        output: {
          base64Data: PNG,
          filePath: "/a.png",
          mimeType: "image/png",
          modifiedAt: 0,
          state: "image",
        },
        state: "output-available",
        toolCallId: `call-${index}`,
        type: "tool-read_file",
      }),
    ),
    role: "assistant",
  };
  (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  return (model: AIGatewayModel.Type) =>
    roomForRead({
      chatId,
      messageId,
      model,
      partId: StoreId.newPartId(),
      sessionId,
      wanted: WANTED,
    });
}

describe("roomForRead", () => {
  it.each([
    // Its window less the reply's reserve is 168,000, and room is made at 85%.
    {
      contextLength: 200_000,
      name: "a chat with room",
      room: WANTED,
      used: 40_000,
    },
    {
      contextLength: 200_000,
      name: "a fuller chat",
      room: 32_800,
      used: 110_000,
    },
    { contextLength: 200_000, name: "a full chat", room: 6000, used: 150_000 },
    // Past its reserve too, a read adds only what the window still has.
    {
      contextLength: 200_000,
      name: "a chat past its reserve",
      room: 1000,
      used: 197_000,
    },
    {
      contextLength: 200_000,
      name: "a chat past its window",
      room: 0,
      used: 205_000,
    },
    // Nothing counted yet, on a model with a small window.
    { contextLength: 48_000, name: "a new chat", room: 6000, used: undefined },
    {
      contextLength: undefined,
      name: "a model of unknown window",
      room: WANTED,
      used: 900_000,
    },
  ])("gives $name $room tokens", async ({ contextLength, room, used }) => {
    const model = modelWith({ canonicalId: "small", contextLength });
    const ask = await chatOf(used, "small");
    expect(await ask(model)).toBe(room);
  });

  it("stops at the prompt size a model costs more from", async () => {
    const model = {
      ...modelWith({ canonicalId: "haiku", contextLength: 200_000 }),
      pricing: { higherPriceFromPromptTokens: 100_000, input: 1, output: 5 },
    };
    const ask = await chatOf(60_000, "haiku");
    expect(await ask(model)).toBe(25_000);
  });

  it("counts pictures this reply already read, and reads still under way", async () => {
    const model = modelWith({ canonicalId: "small", contextLength: 200_000 });
    const ask = await chatOf(60_000, "small", 10);
    // 142,800 less 60,000 and ten pictures at 1,600 with a little text.
    const [first, second] = await Promise.all([ask(model), ask(model)]);
    expect(first).toBe(WANTED);
    expect(second).toBeGreaterThan(14_000);
    expect(second).toBeLessThan(14_800);
  });

  it("goes by the count of the model before a switch", async () => {
    const ask = await chatOf(150_000, "roomy");
    const model = modelWith({ canonicalId: "small", contextLength: 200_000 });
    expect(await ask(model)).toBe(6000);
  });
});
