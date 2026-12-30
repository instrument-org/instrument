import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { leadInUnread } from "./unread-lead-in";

const sessionId = StoreId.newSessionId();
const messageId = StoreId.newMessageId();

const metadata = () => ({
  createdAt: new Date("2026-12-28T12:00:00Z"),
  id: StoreId.newPartId(),
  messageId,
  sessionId,
});

const words = (
  extra: Partial<SessionMessagePart.TextPart> = {},
): SessionMessagePart.TextPart => ({
  metadata: metadata(),
  state: "done",
  text: "Ten shelves need new labels.",
  type: "text",
  ...extra,
});

const summarized = words({
  providerMetadata: { "claude-account": { signature: "c2lnbmVk" } },
});

const turnedBack = {
  errorText: "No card went up",
  input: {},
  metadata: { ...metadata(), endedAt: new Date("2026-12-28T12:00:01Z") },
  state: "output-error",
  toolCallId: "call-1",
  type: "tool-choose",
  // Only its type and state are read.
} as unknown as SessionMessagePart.Type;

/** The person's message, an earlier step, then the step putting the card up. */
function turn(
  earlier: SessionMessagePart.Type[],
  asking: SessionMessagePart.Type[],
) {
  return [
    { id: StoreId.newMessageId(), parts: [words()], role: "user" },
    { id: StoreId.newMessageId(), parts: earlier, role: "assistant" },
    { id: messageId, parts: asking, role: "assistant" },
    // Only these fields are read.
  ] as unknown as SessionMessage.WithParts[];
}

describe("leadInUnread", () => {
  it.each([
    { asking: [summarized], earlier: [], name: "a summary", unread: true },
    { asking: [words()], earlier: [], name: "words as written", unread: false },
    {
      asking: [words()],
      earlier: [summarized],
      name: "a summary in an earlier step",
      unread: false,
    },
    {
      asking: [
        summarized,
        words({ metadata: { ...metadata(), sentBy: StoreId.newPartId() } }),
      ],
      earlier: [],
      name: "a summary beside a message sent whole",
      unread: false,
    },
    {
      asking: [summarized],
      earlier: [turnedBack],
      name: "a summary after a card was turned back",
      unread: false,
    },
  ])("is $unread for $name", ({ asking, earlier, unread }) => {
    expect(leadInUnread(turn(earlier, asking), messageId)).toBe(unread);
  });
});
