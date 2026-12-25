import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessagePart } from "../../schemas/session/message-part";
import {
  assistantMessage,
  at,
  messageId,
  partId,
  sessionId,
} from "../records/test-records";
import { turnOutcome } from "./turn-outcome";

const SESSION = sessionId(1);

function reply(
  metadata: Partial<SessionMessage.Assistant["metadata"]>,
  bashOutput?: object,
): SessionMessage.WithParts {
  const message = assistantMessage(SESSION, messageId(1), at(1), {
    finishedAt: at(2),
    ...metadata,
  });
  return {
    ...message,
    parts: bashOutput
      ? [
          SessionMessagePart.coerce({
            input: { command: "ls" },
            metadata: {
              createdAt: at(1),
              id: partId(1),
              messageId: messageId(1),
              sessionId: SESSION,
            },
            output: bashOutput,
            state: "output-available",
            toolCallId: "call-1",
            type: "tool-bash",
          }),
        ]
      : [],
  };
}

const bash = { command: "ls", exitCode: 0, stderr: "", stdout: "" };

describe("turnOutcome", () => {
  it.each<[string, Partial<Parameters<typeof turnOutcome>[0]>, string]>([
    ["a reply", { replies: [reply({ finishReason: "stop" })] }, "finished"],
    [
      "a reply, with an error an attempt before it had",
      {
        error: new Error("socket hang up"),
        replies: [reply({ finishReason: "stop" })],
      },
      "finished",
    ],
    [
      "calls that handed the work to a task",
      {
        replies: [reply({ finishReason: "tool-calls" }, bash)],
      },
      "finished",
    ],
    [
      "calls no request followed, for an error",
      {
        error: new Error("Could not read the chat"),
        replies: [reply({ finishReason: "tool-calls" }, bash)],
      },
      "failed",
    ],
    [
      "a card a command put up",
      {
        replies: [
          reply(
            { finishReason: "tool-calls" },
            { ...bash, asks: [{ id: "ask-1" }] },
          ),
        ],
      },
      "card",
    ],
    [
      "a reply cut off at the output limit",
      { replies: [reply({ finishReason: "length" })] },
      "limit",
    ],
    [
      "a request that timed out, after an earlier step's reply",
      {
        replies: [
          reply({ finishReason: "stop" }),
          reply({
            error: { kind: "aborted", message: "Aborted", reason: "timeout" },
            finishReason: "aborted",
          }),
        ],
      },
      "failed",
    ],
    [
      "a reply its provider ended on an error",
      { replies: [reply({ finishReason: "error" })] },
      "failed",
    ],
    [
      "a reply that never finished",
      { replies: [reply({ finishedAt: undefined })] },
      "failed",
    ],
    ["no reply", { error: new Error("No such model") }, "failed"],
    [
      "a stop, whatever it had replied",
      { replies: [reply({ finishReason: "stop" })], wasStopped: true },
      "stopped",
    ],
  ])("reads %s", (_, turn, how) => {
    expect(
      turnOutcome({
        error: undefined,
        replies: [],
        wasStopped: false,
        ...turn,
      }),
    ).toBe(how);
  });
});
