import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { latestStepIn } from "./step-label";

const sessionId = StoreId.newSessionId();

function assistant(
  ...calls: {
    input: Record<string, string | undefined>;
    streaming?: boolean | undefined;
  }[]
): SessionMessage.WithParts {
  const messageId = StoreId.newMessageId();
  return {
    id: messageId,
    metadata: {
      createdAt: new Date(0),
      finishReason: "tool-calls",
      modelId: "mock-model",
      providerId: "mock-provider",
      sessionId,
    },
    parts: calls.map(({ input, streaming = false }, index) =>
      SessionMessagePart.coerce({
        // A call streaming in holds only what has arrived of its input.
        input: streaming ? input : { command: "ls", yieldMs: 30_000, ...input },
        metadata: {
          createdAt: new Date(0),
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        state: streaming ? "input-streaming" : "input-available",
        toolCallId: StoreId.ToolCallSchema.parse(`call-${index}`),
        type: "tool-bash",
      }),
    ),
    role: "assistant",
  };
}

describe("latestStepIn", () => {
  it.each([
    [
      "the phase over the call's own label",
      [{ input: { activity: "Charting the numbers", explanation: "Running" } }],
      "Charting the numbers",
    ],
    [
      "the label when the call named no phase",
      [{ input: { explanation: "Listing the folder" } }],
      "Listing the folder",
    ],
    [
      "the call before while a new phase is still arriving",
      [
        { input: { activity: "Finding the notes" } },
        { input: { activity: "Writ" }, streaming: true },
      ],
      "Finding the notes",
    ],
    [
      "a new phase once the call has moved past it",
      [
        { input: { activity: "Finding the notes" } },
        {
          input: { activity: "Writing the brief", explanation: "Wri" },
          streaming: true,
        },
      ],
      "Writing the brief",
    ],
    [
      "a whole phase before the next field has begun",
      [
        { input: { activity: "Finding the notes" } },
        { input: { activity: "Writing the brief" }, streaming: true },
      ],
      "Finding the notes",
    ],
    [
      "the call's label while a phase written after it is still arriving",
      [
        { input: { activity: "Finding the notes" } },
        {
          input: { explanation: "Writing the brief", activity: "Wri" },
          streaming: true,
        },
      ],
      "Writing the brief",
    ],
    [
      "the call before while its only label is still arriving",
      [
        { input: { activity: "Finding the notes" } },
        { input: { explanation: "Wri" }, streaming: true },
      ],
      "Finding the notes",
    ],
  ])("reads %s", (_case, calls, expected) => {
    expect(latestStepIn([assistant(...calls)])).toBe(expected);
  });

  const title = "Reading the 2018 plans";
  it.each([
    [
      "the call's own label",
      [{ input: { activity: title, explanation: "Reading part 3" } }],
      "Reading part 3",
    ],
    [
      "the last whole label while the next is still arriving",
      [
        { input: { activity: title, explanation: "Reading part 2" } },
        { input: { activity: title, explanation: "Rea" }, streaming: true },
      ],
      "Reading part 2",
    ],
    [
      "the phase over a label from the phase before it",
      [
        { input: { activity: "Finding the plans", explanation: "Looking" } },
        { input: { activity: title, explanation: "Rea" }, streaming: true },
      ],
      title,
    ],
    [
      "the phase when the call has no label",
      [{ input: { activity: title } }],
      title,
    ],
  ])("under a name the phase repeats, reads %s", (_case, calls, expected) => {
    expect(latestStepIn([assistant(...calls)], title)).toBe(expected);
  });
});
