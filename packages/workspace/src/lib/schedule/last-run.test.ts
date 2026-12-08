import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ensureChat } from "../chat/chat-records";
import { ChatWrites } from "../chat-writes";
import { lastScheduledRunDue } from "./last-run";

const DUE = Date.parse("2026-12-07T13:00:00Z");

function userMessage(
  sessionId: StoreId.Session,
  part:
    | {
        data: { by: "schedule"; due: number; name: string; timeZone: string };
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
