import { describe, expect, it } from "vitest";

import { STOPPED_TOOL_CALL_ERROR_TEXT } from "../constants";
import { SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { MESSAGES_DONE_KEY } from "./message-card-sends";

const at = new Date("2026-12-30T10:00:00Z");
const sessionId = StoreId.newSessionId();
const cardPart = StoreId.PartSchema.parse("prt_01M0000000000000000000000C");
const cardMessage = StoreId.newMessageId();
const pressId = StoreId.newMessageId();

const meta = (messageId: StoreId.Message, id = StoreId.newPartId()) => ({
  createdAt: at,
  id,
  messageId,
  sessionId,
});

/** The reply with the card, marked done for the press or not. */
const card = (isDone = false) =>
  reply({
    id: cardMessage,
    parts: [
      {
        metadata: {
          ...meta(cardMessage, cardPart),
          ...(isDone && {
            [MESSAGES_DONE_KEY]: [
              { as: "Sent", asked: pressId, at: at.toISOString(), fence: 0 },
            ],
          }),
        },
        text: "Here it is.",
        type: "text",
      },
    ],
  });

function reply({
  error,
  id = StoreId.newMessageId(),
  parts = [],
}: {
  error?: SessionMessage.Assistant["metadata"]["error"];
  id?: StoreId.Message;
  parts?: SessionMessagePart.Type[];
} = {}): SessionMessage.WithParts {
  return {
    id,
    metadata: {
      createdAt: at,
      ...(error && { error }),
      finishReason: error ? "aborted" : "stop",
      modelId: "test-model",
      providerId: "test-provider",
      sessionId,
    },
    parts,
    role: "assistant",
  };
}

function press(id = pressId): SessionMessage.WithParts {
  return {
    id,
    metadata: { createdAt: at, sessionId },
    parts: [
      { metadata: meta(id), text: "Send now", type: "text" },
      {
        data: {
          action: "Send now",
          messages: [
            {
              body: "Could we move it to Friday?",
              card: { fence: 0, messageId: cardMessage, partId: cardPart },
              kind: "email",
              to: "Dana <dana@example.com>",
            },
          ],
        },
        metadata: meta(id),
        type: "data-messageAction",
      },
    ],
    role: "user",
  };
}

function typed(text: string): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: { createdAt: at, sessionId },
    parts: [{ metadata: meta(id), text, type: "text" }],
    role: "user",
  };
}

const stopped = (reason: SessionMessage.AbortReason = "manual") =>
  reply({ error: { kind: "aborted", message: "Aborted", reason } });

/** The place of each message told that the press was stopped. */
function toldOn(messages: SessionMessage.WithParts[]): number[] {
  const told: number[] = [];
  SessionMessage.toUIMessages(messages, {
    onNote: ({ carriedOn, text }) => {
      if (text.includes("cancels that press")) {
        told.push(messages.findIndex(({ id }) => id === carriedOn));
      }
    },
  });
  return told;
}

describe("a press on a message card the person stopped", () => {
  it("is called off on their next message, and only there", () => {
    expect(
      toldOn([
        card(),
        press(),
        stopped(),
        typed("What soup feeds eight?"),
        reply(),
        typed("Thanks"),
      ]),
    ).toEqual([3]);
  });

  it("is called off when the stop landed on a call it was making", () => {
    const id = StoreId.newMessageId();
    const call = {
      errorText: STOPPED_TOOL_CALL_ERROR_TEXT,
      input: { command: "instrument app gmail" },
      metadata: meta(id),
      state: "output-error",
      toolCallId: StoreId.ToolCallSchema.parse("call_1"),
      type: "tool-bash",
      // The bash call's input has more than this test reads.
    } as unknown as SessionMessagePart.Type;
    expect(
      toldOn([
        card(),
        press(),
        reply({ id, parts: [call] }),
        typed("What soup feeds eight?"),
      ]),
    ).toEqual([3]);
  });

  it.each([
    ["it was done first", [card(true), press(), stopped(), typed("Thanks")]],
    [
      "it was tried again and finished",
      [card(), press(), stopped(), reply(), typed("Thanks")],
    ],
    [
      "a newer message took over rather than Stop",
      [card(), press(), stopped("superseded"), typed("Use Friday the 8th")],
    ],
    [
      "they press it again",
      [card(), press(), stopped(), press(StoreId.newMessageId())],
    ],
  ])("still stands when %s", (_when, messages) => {
    expect(toldOn(messages)).toEqual([]);
  });
});
