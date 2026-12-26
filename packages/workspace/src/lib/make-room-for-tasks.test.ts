import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { withTestRecords } from "../test/helpers/with-test-records";
import { ChatWrites } from "./chat-writes";
import { createSession } from "./create-session";
import { madeRoomForTasks } from "./make-room-for-tasks";
import { getWorkspaceConfig } from "./workspace-config";

withTestRecords();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const model = createMockAIGatewayModel({
  canonicalId: "test-model",
  contextLength: 60_000,
  features: ["inputText", "inputImage", "outputText", "tools"],
});

/** A step that read an image, in a request of `inputTokens`. */
function readImage(
  sessionId: StoreId.Session,
  inputTokens: number,
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  return {
    id,
    metadata: {
      createdAt,
      finishedAt: createdAt,
      finishReason: "tool-calls",
      modelId: model.canonicalId,
      providerId: "openai",
      sessionId,
      usage: {
        inputTokenDetails: {
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          noCacheTokens: inputTokens,
        },
        inputTokens,
        outputTokenDetails: { reasoningTokens: 0, textTokens: 10 },
        outputTokens: 10,
        totalTokens: inputTokens + 10,
      },
    },
    parts: [
      SessionMessagePart.coerce({
        input: { activity: "Looking", explanation: "", filePath: "/a.png" },
        metadata: {
          createdAt,
          endedAt: createdAt,
          id: StoreId.newPartId(),
          messageId: id,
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
        toolCallId: `call-${id}`,
        type: "tool-read_file",
      }),
    ],
    role: "assistant",
  };
}

describe("madeRoomForTasks", () => {
  // Images are stored as blobs beside the log, and their text alone is far
  // too short to be worth clearing.
  it("clears the images a nearly full chat read", async () => {
    const captured = vi.spyOn(getWorkspaceConfig(), "captureException");
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    (await createSession({ chatId, sessionId }))._unsafeUnwrap();
    const steps = Array.from({ length: 16 }, () => {
      // Ids made in the same millisecond sort in no set order.
      vi.setSystemTime(Date.now() + 1000);
      return readImage(sessionId, 58_000);
    });
    for (const step of steps) {
      (await ChatWrites.saveMessageWithParts(step, chatId))._unsafeUnwrap();
    }

    expect(
      await madeRoomForTasks({
        callPartId: steps.at(-1)?.parts[0]?.metadata.id,
        chatId,
        model,
        sessionId,
      }),
    ).toBe(true);
    expect(captured).not.toHaveBeenCalled();
  });
});
