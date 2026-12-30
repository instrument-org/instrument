import { expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { transcriptMessage } from "./transcript-message";

// A card's button reads as being done, and its edit as sent, from these.
it.each([
  ["data-messageAction", { action: "Compose draft", messages: [] }],
  ["data-messageSend", { body: "Hi", kind: "email" }],
])("keeps a press on a message card: %s", (type, data) => {
  const id = StoreId.newMessageId();
  const sessionId = StoreId.newSessionId();
  const createdAt = new Date(0);
  const light = transcriptMessage({
    id,
    metadata: { createdAt, sessionId },
    parts: [
      {
        data,
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        type,
      },
    ],
    role: "user",
    // The press alone, with only the fields the transcript reads.
  } as unknown as SessionMessage.WithParts);
  expect(light?.parts.map((part) => part.type)).toEqual([type]);
});
