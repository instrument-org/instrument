import { expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { ChatWrites } from "../chat-writes";
import { chatErrorsForAgentText } from "./chat-errors-for-agent";

it("copies a failed request and a failed call whole, ahead of where the chat is", async () => {
  const model = createMockAIGatewayModel({ author: "anthropic" });
  createMockChatConfig(ChatIdSchema.parse("mock"), { model });
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const createdAt = new Date("2026-11-05T12:00:00Z");
  await ChatWrites.startSession(chatId, { createdAt, id: sessionId });
  const messageId = StoreId.newMessageId();
  const partId = StoreId.newPartId();
  const metadata = {
    aiGatewayModel: model,
    createdAt,
    error: { kind: "unknown", message: "Overloaded", cause: "socket closed" },
    finishReason: "unknown",
    modelId: "m",
    providerId: "p",
    sessionId,
  } as const;
  await ChatWrites.saveMessage(
    { id: messageId, metadata, role: "assistant" },
    chatId,
  );
  await ChatWrites.savePart(
    {
      input: { command: "instrument app sheets read --sheet August" },
      metadata: { createdAt, id: partId, messageId, sessionId },
      output: {
        command: "instrument app sheets read --sheet August",
        exitCode: 2,
        output: "Unknown option --sheet",
      },
      state: "output-available",
      toolCallId: "call_1",
      type: "tool-bash",
      // Only the fields the copy reads.
    } as unknown as SessionMessagePart.Type,
    chatId,
  );

  const text = await chatErrorsForAgentText({
    errors: [
      { messageId, title: "Retried: transient" },
      { messageId, partId, title: "Command failed (exit 2)" },
    ],
    id: chatId,
    sessionId,
  });

  expect(text).toContain("These 2 errors happened behind one reply");
  expect(text).toContain("socket closed");
  expect(text.indexOf("2. Command failed (exit 2)")).toBeLessThan(
    text.indexOf("Unknown option --sheet"),
  );
  expect(text.indexOf("Unknown option --sheet")).toBeLessThan(
    text.indexOf("Its records: "),
  );
});
