import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { repeatedSteps } from "./repeated-steps";

const sessionId = StoreId.newSessionId();

interface Call {
  activity?: string;
  command?: string;
  durationMs?: number;
  printed?: string;
  ranForMs?: number;
}

function step(...calls: Call[]): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: {
      createdAt: new Date(0),
      finishReason: "tool-calls",
      modelId: "m",
      providerId: "p",
      sessionId,
    },
    parts: calls.map((call) =>
      SessionMessagePart.coerce({
        input: {
          activity: call.activity ?? "Checking",
          command: call.command ?? "cat status.txt",
        },
        metadata: {
          createdAt: new Date(0),
          endedAt: new Date(call.ranForMs ?? 100),
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
          startedAt: new Date(0),
        },
        output: {
          combined: call.printed ?? "pending",
          command: call.command ?? "cat status.txt",
          durationMs: call.durationMs ?? 100,
          exitCode: 0,
        },
        state: "output-available",
        toolCallId: StoreId.newPartId(),
        type: "tool-bash",
      }),
    ),
    role: "assistant",
  };
}

function wrote(): SessionMessage.WithParts {
  return {
    id: StoreId.newMessageId(),
    metadata: { createdAt: new Date(0), sessionId },
    parts: [],
    role: "user",
  };
}

describe("repeatedSteps", () => {
  it.each<[string, SessionMessage.WithParts[], number]>([
    [
      "counts steps that differ only in how the call is described and how long it took",
      [
        step({ activity: "Checking", durationMs: 10 }),
        step({ activity: "Checking again", durationMs: 20 }),
        step({ activity: "Still checking", durationMs: 30 }),
      ],
      3,
    ],
    [
      "starts over at a different result",
      [step({}), step({}), step({ printed: "done" })],
      1,
    ],
    [
      "starts over at a different call",
      [step({}), step({ command: "ls" }), step({})],
      1,
    ],
    ["starts over at a message", [step({}), step({}), wrote(), step({})], 1],
    [
      "takes calls made side by side as one step",
      [wrote(), step({}, {}, {}, {}, {})],
      1,
    ],
    [
      "counts none that waited on something",
      [step({ ranForMs: 30_000 }), step({ ranForMs: 30_000 })],
      0,
    ],
  ])("%s", (_case, messages, expected) => {
    expect(repeatedSteps(messages)).toBe(expected);
  });
});
