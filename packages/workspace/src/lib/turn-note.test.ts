import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { MID_TURN_NOTE } from "./chat/mid-turn";
import { CUT_OFF_NOTE } from "../model-text/request/turn-notes";
import { ChatIdSchema } from "../schemas/chat-id";
import { withTestRecords } from "../test/helpers/with-test-records";
import { cutOffAtOutputLimit, cutOffInWords, turnNoteFor } from "./turn-note";

const sessionId = StoreId.newSessionId();
const createdAt = new Date("2026-10-07T12:00:00Z");

function message(
  role: "assistant" | "user",
  parts: ("midTurn" | "text" | "tool" | "wake")[],
  extra: {
    error?: "appClosed" | true;
    finishReason?: "length" | "stop";
    synthetic?: boolean;
  } = {},
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const meta = () => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId: id,
    sessionId,
  });
  const built = parts.map((kind): SessionMessagePart.Type => {
    switch (kind) {
      case "midTurn": {
        return {
          data: { text: MID_TURN_NOTE },
          metadata: meta(),
          type: "data-intent",
        };
      }
      case "text": {
        return { metadata: meta(), state: "done", text: "Hi.", type: "text" };
      }
      case "tool": {
        const command = "ls";
        return {
          input: { command, explanation: "Working", yieldMs: 1000 },
          metadata: { ...meta(), endedAt: createdAt },
          output: {
            command,
            commands: [command],
            durationMs: 0,
            exitCode: 0,
            omittedBytes: 0,
            output: "",
          },
          state: "output-available",
          toolCallId: `call-${StoreId.newPartId()}`,
          type: "tool-bash",
        };
      }
      case "wake": {
        return {
          data: {
            events: [
              {
                status: "done",
                sessionId: StoreId.SessionSchema.parse(
                  "ses_01K4M8C2B5N7R0T3V6X9Z1D4F7",
                ),
                title: "Lisbon hotel",
              },
            ],
          },
          metadata: meta(),
          type: "data-taskEvent",
        };
      }
    }
  });
  return role === "user"
    ? {
        id,
        metadata: { createdAt, sessionId },
        parts: built,
        role,
      }
    : {
        id,
        metadata: {
          createdAt,
          finishReason: extra.finishReason ?? "stop",
          modelId: "m",
          providerId: "p",
          sessionId,
          ...(extra.synthetic ? { synthetic: true } : {}),
          ...(extra.error
            ? {
                error: {
                  kind: "aborted" as const,
                  message: "Aborted",
                  ...(extra.error === "appClosed" && {
                    appClosed: true as const,
                  }),
                },
              }
            : {}),
        },
        parts: built,
        role,
      };
}

describe("cutOffAtOutputLimit", () => {
  const asked = message("user", ["text"]);
  const cutOff = message("assistant", ["text"], { finishReason: "length" });

  it.each<[string, SessionMessage.WithParts[], boolean]>([
    ["a step after a reply that ran out of room", [asked, cutOff], true],
    [
      "a step after a reply that finished",
      [asked, message("assistant", ["text"])],
      false,
    ],
    [
      "a step after a call that ran out of room mid-input",
      [
        asked,
        message("assistant", ["text", "tool"], { finishReason: "length" }),
      ],
      true,
    ],
    [
      "the retry of a step that failed",
      [
        asked,
        message("assistant", ["text"], { error: true, finishReason: "length" }),
      ],
      false,
    ],
    [
      "the turn after the synthetic message that ends the run",
      [
        asked,
        cutOff,
        message("assistant", [], { finishReason: "length", synthetic: true }),
      ],
      false,
    ],
    ["the first step of a turn", [asked], false],
  ])("%s", (_, messages, expected) => {
    expect(cutOffAtOutputLimit(messages)).toBe(expected);
  });
});

describe("cutOffInWords", () => {
  const asked = message("user", ["text"]);
  const closedOn = (...parts: ("text" | "tool")[]) =>
    message("assistant", parts, { error: "appClosed" });

  it.each<[string, SessionMessage.WithParts[], boolean]>([
    ["words the app closed on", [asked, closedOn("text")], true],
    [
      "a try at those words that failed",
      [asked, closedOn("text"), message("assistant", [], { error: true })],
      true,
    ],
    ["words after a call", [asked, closedOn("tool", "text")], true],
    ["a call after its words", [asked, closedOn("text", "tool")], false],
    [
      "words the person stopped",
      [asked, message("assistant", ["text"], { error: true })],
      false,
    ],
    [
      "words the person wrote after",
      [asked, closedOn("text"), message("user", ["text"])],
      false,
    ],
  ])("reads %s", (_name, messages, expected) => {
    expect(cutOffInWords(messages)).toBe(expected);
  });
});

describe("turnNoteFor", () => {
  const records = withTestRecords();

  it("reads the reply a first turn's session context was filed after", async () => {
    const chatId = ChatIdSchema.parse("mock");
    const asked = message("user", ["text"]);
    const cutOff = message("assistant", ["text"], { error: "appClosed" });
    const id = StoreId.newMessageId();
    await records.service.startSession(chatId, { createdAt, id: sessionId });
    for (const each of [
      asked,
      cutOff,
      {
        id,
        metadata: {
          agentName: "instrument",
          createdAt,
          realRole: "system",
          sessionId,
        },
        parts: [],
        role: "session-context",
      } satisfies SessionMessage.WithParts,
    ]) {
      const { parts, ...body } = each;
      await records.service.appendMessage(chatId, body);
      for (const part of parts) {
        await records.service.appendPart(chatId, part);
      }
    }
    expect(await turnNoteFor({ chatId, sessionId })).toEqual({
      kind: "cut-off",
      text: CUT_OFF_NOTE,
    });
  });
});
