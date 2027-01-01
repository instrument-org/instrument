import { afterEach, describe, expect, it, vi } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { sessionToMarkdown } from "./session-to-markdown";
import { withholdNotes, withoutWithheldNotes } from "./withheld-notes";

const at = new Date("2026-01-01T10:00:00Z");
const sessionId = StoreId.newSessionId();

function partMetadata(messageId: StoreId.Message) {
  return { createdAt: at, id: StoreId.newPartId(), messageId, sessionId };
}

function conversation(): SessionMessage.WithParts[] {
  const asked = StoreId.newMessageId();
  const replied = StoreId.newMessageId();
  return [
    {
      id: asked,
      metadata: { createdAt: at, sessionId },
      parts: [
        {
          metadata: partMetadata(asked),
          text: "Which jars are empty?",
          type: "text",
        },
        {
          data: { minutes: 300 },
          metadata: partMetadata(asked),
          type: "data-messageGap",
        },
      ],
      role: "user",
    },
    {
      id: replied,
      metadata: {
        aiGatewayModel: undefined,
        createdAt: at,
        finishReason: "tool-calls",
        modelId: "a-model",
        providerId: "a-provider",
        sessionId,
      },
      parts: [
        {
          input: {
            command: "rg -l empty pantry",
            explanation: "Looking",
            yieldMs: 10_000,
          },
          metadata: { ...partMetadata(replied), endedAt: at },
          output: {
            command: "rg -l empty pantry",
            commands: ["rg"],
            durationMs: 5,
            exitCode: 0,
            hiddenErrors: {
              failed: [{ error: "pantry: not found", exitCode: 2, name: "rg" }],
              more: 0,
            },
            omittedBytes: 0,
            output: "cardamom.txt",
          },
          state: "output-available",
          toolCallId: StoreId.ToolCallSchema.parse("call_1"),
          type: "tool-bash",
        },
      ],
      role: "assistant",
    },
  ];
}

const transcript = (messages: SessionMessage.WithParts[]) =>
  sessionToMarkdown({
    createdAt: at,
    id: sessionId,
    messages,
    title: "Pantry",
  });

describe("withholdNotes", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("leaves the named notes out of what a model and a transcript read", async () => {
    const messages = conversation();
    const whole = await transcript(messages);
    expect(whole).toContain("pantry: not found");
    expect(whole).toContain("The user last wrote in this chat");

    vi.stubEnv("INSTRUMENT_WITHHELD_NOTES", "");
    withholdNotes(["hiddenErrors", "messageGap"]);

    const text = await transcript(messages);
    expect(text).not.toContain("pantry: not found");
    expect(text).not.toContain("The user last wrote in this chat");
    expect(text).toContain("cardamom.txt");
    expect(text).toContain("Which jars are empty?");
    // The records keep them.
    expect(JSON.stringify(messages)).toContain("pantry: not found");
    expect(withoutWithheldNotes(messages)).toHaveLength(messages.length);
  });

  it.each(["output", "text", "attachments", "hiddenError"])(
    "refuses %s, which names no note",
    (name) => {
      vi.stubEnv("INSTRUMENT_WITHHELD_NOTES", "");
      expect(() => {
        withholdNotes([name]);
      }).toThrow(`No note is named ${name}.`);
    },
  );
});
