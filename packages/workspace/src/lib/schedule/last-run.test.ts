import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { ensureChat } from "../chat/chat-records";
import { ChatWrites } from "../chat-writes";
import {
  isRunAlone,
  lastScheduledRunDue,
  lastScheduledRunOver,
  lastScheduledRunPart,
  scheduledRunAtClose,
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
    | {
        data: SessionMessageDataPart.JobEventDataPart;
        type: "data-jobEvent";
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

describe("isRunAlone", () => {
  it("is so from a run's start until the person types, a command's end in between included", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const words = { state: "done", text: "Every day", type: "text" } as const;
    const add = async (part: Parameters<typeof userMessage>[1]) => {
      (
        await ChatWrites.saveMessageWithParts(
          userMessage(sessionId, part),
          chatId,
        )
      )._unsafeUnwrap();
      return isRunAlone(chatId);
    };
    expect(await isRunAlone(chatId)).toBe(false);
    expect(await add(words)).toBe(false);
    expect(
      await add({
        data: {
          by: "schedule",
          due: DUE,
          name: "Morning news",
          timeZone: "America/New_York",
        },
        type: "data-scheduledRun",
      }),
    ).toBe(true);
    expect(
      await add({
        data: {
          events: [
            {
              command: "sleep 1",
              durationMs: 1000,
              id: "bg_1",
              logFilePath: "bg_1.log",
              status: "exited",
            },
          ],
        },
        type: "data-jobEvent",
      }),
    ).toBe(true);
    expect(await add(words)).toBe(false);
  });
});

describe("scheduledRunAtClose", () => {
  const reply = (
    sessionId: StoreId.Session,
    finish: typeof closed | typeof whole,
  ): SessionMessage.WithParts => ({
    id: StoreId.newMessageId(),
    metadata: {
      createdAt: new Date(),
      modelId: "test-model",
      providerId: "test-provider",
      sessionId,
      ...finish,
    },
    parts: [],
    role: "assistant",
  });
  const closed = {
    error: { appClosed: true, kind: "aborted", message: "Aborted" },
    finishedAt: new Date(),
    finishReason: "aborted",
  } as const;
  const whole = { finishedAt: new Date(), finishReason: "stop" } as const;
  const words = { state: "done", text: "Try again", type: "text" } as const;

  it.each([
    { left: "cutOff", of: "a run that never began", since: () => [] },
    {
      left: "cutOff",
      of: "a reply the app closed on",
      since: (id: StoreId.Session) => [reply(id, whole), reply(id, closed)],
    },
    {
      left: "ended",
      of: "a whole reply",
      since: (id: StoreId.Session) => [reply(id, whole)],
    },
    {
      left: "answered",
      of: "a run the person has written after",
      since: (id: StoreId.Session) => [
        reply(id, closed),
        userMessage(id, words),
      ],
    },
  ])("reads $of as $left", async ({ left, since }) => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const run = userMessage(sessionId, {
      data: {
        by: "schedule",
        due: DUE,
        name: "Morning news",
        timeZone: "America/New_York",
      },
      type: "data-scheduledRun",
    });
    for (const message of [run, ...since(sessionId)]) {
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    }
    expect(await scheduledRunAtClose({ chatId, due: DUE })).toBe(left);
    // One whose message was never written, with an earlier run the latest.
    expect(await scheduledRunAtClose({ chatId, due: DUE + 1 })).toBe(undefined);
  });
});
