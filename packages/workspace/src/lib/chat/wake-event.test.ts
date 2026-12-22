import { describe, expect, it } from "vitest";

import {
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  RESTARTED_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { transcriptMessage } from "../transcript/transcript-message";
import { isRestartedOn, replacesPendingEvent } from "./wake-event";

const sessionId = StoreId.newSessionId();
const event = (status: "done" | "error" | "overdue") => ({
  status,
  sessionId,
  title: "Task",
});

describe("replacesPendingEvent", () => {
  it.each([
    [undefined, "overdue", true],
    [undefined, "done", true],
    ["overdue", "overdue", true],
    ["overdue", "done", true],
    ["overdue", "error", true],
    ["done", "overdue", false],
    ["error", "overdue", false],
    ["done", "error", true],
  ] as const)("waiting %s, incoming %s: %s", (waiting, incoming, expected) => {
    expect(
      replacesPendingEvent(
        waiting === undefined ? undefined : event(waiting),
        event(incoming),
      ),
    ).toBe(expected);
  });
});

describe("isRestartedOn", () => {
  /** A reply whose one bash call ended with `errorText`, as the transcript reads it. */
  const replyCutOffWith = (errorText: string) => {
    const id = StoreId.newMessageId();
    const createdAt = new Date("2026-12-22T12:00:00Z");
    const stored = {
      id,
      metadata: { createdAt, finishReason: "tool-calls", sessionId },
      parts: [
        {
          errorText,
          input: { command: "sleep 90" },
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId,
            startedAt: createdAt,
          },
          state: "output-error",
          toolCallId: StoreId.newPartId(),
          type: "tool-bash",
        },
      ],
      role: "assistant",
    };
    // A stored message as the store hands it back; only the fields read here.
    const read = transcriptMessage(
      stored as unknown as SessionMessage.WithParts,
    );
    if (!read) {
      throw new Error("Not a transcript message");
    }
    return read;
  };

  it.each([
    [RESTARTED_TOOL_CALL_ERROR_TEXT, true],
    [INTERRUPTED_TOOL_CALL_ERROR_TEXT, false],
  ])(
    "reads a transcript's call cut off with %j as restarted: %s",
    (text, restarted) => {
      expect(isRestartedOn(replyCutOffWith(text))).toBe(restarted);
    },
  );
});
