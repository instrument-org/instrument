import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { lastRunReply, readRunVerdict } from "./run-verdict";

describe("readRunVerdict", () => {
  it("reads the reason, then the word on its own line", () => {
    expect(
      readRunVerdict(
        "The reply says it will retry after the rate limit, but nothing is running.\n\nStalled.",
      ),
    ).toEqual({
      reason:
        "The reply says it will retry after the rate limit, but nothing is running.",
      verdict: "stalled",
    });
  });

  it("reads nothing from an answer whose last line is not a verdict", () => {
    expect(
      readRunVerdict("Waiting on the person.\nThe run looks waiting to me."),
    ).toBeUndefined();
  });

  it("reads working as stalled for a run cut off, whose commands ended with the host process", () => {
    const answer =
      "The reply says the export is running and it will report back.\nworking";
    expect([
      readRunVerdict(answer)?.verdict,
      readRunVerdict(answer, { cutOff: true })?.verdict,
    ]).toEqual(["working", "stalled"]);
  });
});

const sessionId = StoreId.newSessionId();

function message(
  role: "assistant" | "user",
  part:
    | {
        data: { by: "schedule"; name: string; timeZone: string };
        type: "data-scheduledRun";
      }
    | { state: "done"; text: string; type: "text" },
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  const parts = [
    {
      ...part,
      metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
    },
  ];
  return role === "user"
    ? { id, metadata, parts, role }
    : {
        id,
        metadata: {
          ...metadata,
          finishReason: "stop",
          modelId: "m",
          providerId: "openai",
        },
        parts,
        role,
      };
}

describe("lastRunReply", () => {
  const run = {
    data: {
      by: "schedule",
      name: "Morning news",
      timeZone: "America/New_York",
    },
    type: "data-scheduledRun",
  } as const;

  it("reads the reply of the run that started last, never an earlier run's", () => {
    const yesterday = [
      message("user", run),
      message("assistant", {
        state: "done",
        text: "Sent the news.",
        type: "text",
      }),
    ];
    expect(lastRunReply(yesterday)).toBe("Sent the news.");
    expect(lastRunReply([...yesterday, message("user", run)])).toBeUndefined();
  });
});
