import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ensureChat } from "../chat/chat-records";
import { ChatWrites } from "../chat-writes";
import {
  lastScheduledRunDue,
  lastScheduledRunOver,
  lastScheduledRunPart,
} from "./last-run";

const DUE = Date.parse("2026-12-07T13:00:00Z");

function userMessage(
  sessionId: StoreId.Session,
  part:
    | {
        data: {
          by: "schedule";
          due: number;
          name: string;
          nudge?: number;
          timeZone: string;
        };
        type: "data-scheduledRun";
      }
    | { state: "done"; text: string; type: "text" },
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  return {
    id,
    metadata,
    parts: [
      {
        ...part,
        metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
      },
    ],
    role: "user",
  };
}

describe("lastScheduledRunDue", () => {
  it("counts a run an edit to an earlier message took back", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const asked = userMessage(sessionId, {
      state: "done",
      text: "Every morning",
      type: "text",
    });
    const run = userMessage(sessionId, {
      data: {
        by: "schedule",
        due: DUE,
        name: "Morning news",
        timeZone: "America/New_York",
      },
      type: "data-scheduledRun",
    });
    for (const message of [asked, run]) {
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    }
    expect(await lastScheduledRunDue(chatId)).toBe(DUE);
    (
      await ChatWrites.retract(chatId, sessionId, [asked.id, run.id], asked.id)
    )._unsafeUnwrap();
    expect(await lastScheduledRunDue(chatId)).toBe(DUE);
  });
});

describe("lastScheduledRunPart", () => {
  it("reads what the latest run started with, a nudge's count included", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const run = {
      by: "schedule" as const,
      due: DUE,
      name: "Morning news",
      timeZone: "America/New_York",
    };
    for (const data of [run, { ...run, nudge: 1 }]) {
      (
        await ChatWrites.saveMessageWithParts(
          userMessage(sessionId, { data, type: "data-scheduledRun" }),
          chatId,
        )
      )._unsafeUnwrap();
    }
    expect(await lastScheduledRunPart(chatId)).toEqual({ ...run, nudge: 1 });
  });
});

describe("lastScheduledRunOver", () => {
  it("is a Run Now's own time, which names no run time, then the end of its reply", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const startedAt = new Date("2026-12-07T15:00:00Z");
    const id = StoreId.newMessageId();
    const metadata = { createdAt: startedAt, sessionId };
    const run: SessionMessage.WithParts = {
      id,
      metadata,
      parts: [
        {
          data: {
            by: "person",
            name: "Morning news",
            timeZone: "America/New_York",
          },
          metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
          type: "data-scheduledRun",
        },
      ],
      role: "user",
    };
    (await ChatWrites.saveMessageWithParts(run, chatId))._unsafeUnwrap();
    expect(await lastScheduledRunOver(chatId)).toBe(startedAt.getTime());

    const finishedAt = new Date("2026-12-07T15:40:00Z");
    (
      await ChatWrites.saveMessageWithParts(
        {
          id: StoreId.newMessageId(),
          metadata: {
            createdAt: new Date("2026-12-07T15:01:00Z"),
            finishedAt,
            finishReason: "stop",
            modelId: "test-model",
            providerId: "test-provider",
            sessionId,
          },
          parts: [],
          role: "assistant",
        },
        chatId,
      )
    )._unsafeUnwrap();
    expect(await lastScheduledRunOver(chatId)).toBe(finishedAt.getTime());
  });
});
