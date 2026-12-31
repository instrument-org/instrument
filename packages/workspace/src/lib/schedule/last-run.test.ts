import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { recordAsk } from "../chat/asks";
import { ensureChat } from "../chat/chat-records";
import { ChatWrites } from "../chat-writes";
import {
  isRunAlone,
  lastScheduledRun,
  lastScheduledRunDue,
  lastScheduledRunPart,
  scheduledRunAtClose,
} from "./last-run";

const DUE = Date.parse("2026-12-07T13:00:00Z");

function userMessage(
  sessionId: StoreId.Session,
  part:
    | {
        data: SessionMessageDataPart.ScheduledRunDataPart;
        type: "data-scheduledRun";
      }
    | {
        data: SessionMessageDataPart.JobEventDataPart;
        type: "data-jobEvent";
      }
    | {
        data: SessionMessageDataPart.TaskEventDataPart;
        type: "data-taskEvent";
      }
    | { state: "done"; text: string; type: "text" },
  createdAt = new Date(),
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt, sessionId };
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

describe("lastScheduledRunDue of a run the person started for no run time", () => {
  it("is when it started, whatever nudges it got", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const startedAt = DUE + 60 * 60_000;
    const asked = {
      by: "person" as const,
      name: "Morning news",
      timeZone: "America/New_York",
    };
    for (const [data, at] of [
      [{ ...asked, by: "schedule" as const, due: DUE }, DUE],
      [asked, startedAt],
      [{ ...asked, nudge: 1 }, startedAt + 60 * 60_000],
    ] as const) {
      (
        await ChatWrites.saveMessageWithParts(
          userMessage(
            sessionId,
            { data, type: "data-scheduledRun" },
            new Date(at),
          ),
          chatId,
        )
      )._unsafeUnwrap();
    }
    expect(await lastScheduledRunDue(chatId)).toBe(startedAt);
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

const atRest = () => Promise.resolve(false);

describe("when the chat last ran", () => {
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
    expect((await lastScheduledRun(chatId, atRest)).over).toBe(
      startedAt.getTime(),
    );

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
    expect((await lastScheduledRun(chatId, atRest)).over).toBe(
      finishedAt.getTime(),
    );
  });
});

describe("when a run that waited for a task was over", () => {
  const RAN_AT = Date.parse("2026-12-07T13:50:00Z");
  const FIRST_REPLY = Date.parse("2026-12-07T13:52:00Z");
  const LAST_REPLY = Date.parse("2026-12-07T14:20:00Z");
  const task = (stopped: { stoppedBy?: "app" } = {}) => ({
    data: {
      events: [
        {
          sessionId: StoreId.newSessionId(),
          status: "done" as const,
          title: "Read the front pages",
          ...stopped,
        },
      ],
    },
    type: "data-taskEvent" as const,
  });

  it.each([
    { name: "its task's report", note: task(), over: LAST_REPLY },
    // The run times that passed while the app was closed were missed.
    {
      name: "a note that the app closed on its task",
      note: task({ stoppedBy: "app" }),
      over: FIRST_REPLY,
    },
    {
      name: "the person's message",
      note: { state: "done", text: "Thanks", type: "text" } as const,
      over: FIRST_REPLY,
    },
  ])("goes by the reply after $name only for a report", async (row) => {
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "Morning news");
    const run = {
      data: {
        by: "schedule",
        due: RAN_AT,
        name: "Morning news",
        timeZone: "America/New_York",
      },
      type: "data-scheduledRun",
    } as const;
    for (const [part, startedAt, finishedAt] of [
      [run, RAN_AT, FIRST_REPLY],
      [row.note, LAST_REPLY - 60_000, LAST_REPLY],
    ] as const) {
      const asked = userMessage(sessionId, part);
      const metadata = { createdAt: new Date(startedAt), sessionId };
      asked.metadata.createdAt = metadata.createdAt;
      (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();
      (
        await ChatWrites.saveMessageWithParts(
          {
            id: StoreId.newMessageId(),
            metadata: {
              ...metadata,
              finishedAt: new Date(finishedAt),
              finishReason: "stop",
              modelId: "test-model",
              providerId: "test-provider",
            },
            parts: [],
            role: "assistant",
          },
          chatId,
        )
      )._unsafeUnwrap();
    }
    expect((await lastScheduledRun(chatId, atRest)).over).toBe(row.over);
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

describe("how the chat's latest run stopped short", () => {
  const STARTED = new Date("2026-12-07T13:00:05Z");
  const STOPPED = new Date("2026-12-07T13:02:00Z");
  const LAUNCHED = new Date("2026-12-09T09:00:00Z");
  type Reply = Extract<SessionMessage.WithParts, { role: "assistant" }>;
  type Finish = Pick<
    Reply["metadata"],
    "error" | "finishedAt" | "finishReason" | "synthetic"
  >;

  /** A chat whose 8:00 run started at {@link STARTED}, with this reply after it. */
  async function chatWith(
    finish: Finish = { finishReason: "unknown" },
    { said = false }: { said?: boolean } = {},
  ) {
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
    run.metadata.createdAt = STARTED;
    const id = StoreId.newMessageId();
    const metadata = { createdAt: STARTED, sessionId };
    const reply: Reply = {
      id,
      metadata: {
        ...metadata,
        modelId: "test-model",
        providerId: "test-provider",
        ...finish,
      },
      parts: said
        ? [
            {
              metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
              state: "done",
              text: "Reading the mills' price lists",
              type: "text",
            },
          ]
        : [],
      role: "assistant",
    };
    for (const message of [run, reply]) {
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    }
    return { chatId, sessionId };
  }
  const aborted = { kind: "aborted", message: "Aborted" } as const;
  const refused = {
    error: {
      classification: "auth",
      kind: "api-call",
      message: "Sign in",
      name: "APICallError",
      url: "https://api.example.com",
    },
    finishedAt: STOPPED,
    finishReason: "error",
  } as const;

  it.each<{
    finish: Finish;
    how: object | undefined;
    of: string;
    said?: boolean;
  }>([
    {
      finish: {
        error: { ...aborted, appClosed: true, reason: "quit" },
        finishedAt: STOPPED,
        finishReason: "aborted",
      },
      how: { at: STOPPED.getTime(), partway: true, reason: "cutOff" },
      of: "one a quit cut off, by when it quit",
      said: true,
    },
    {
      finish: {
        error: { ...aborted, appClosed: true, reason: "unknown" },
        finishedAt: LAUNCHED,
        finishReason: "aborted",
      },
      how: { at: STARTED.getTime(), partway: true, reason: "cutOff" },
      of: "one a crash cut off, by what it last wrote and not by the launch that found it",
      said: true,
    },
    {
      finish: {
        error: { ...aborted, appClosed: true, restarted: true },
        finishedAt: LAUNCHED,
        finishReason: "aborted",
      },
      how: { at: STARTED.getTime(), reason: "failed" },
      of: "one the host process ended under, with the app open",
    },
    {
      finish: refused,
      how: { at: DUE, reason: "refused", refusal: "sign-in" },
      of: "one refused before it did anything, by the time it was for",
    },
    {
      finish: refused,
      how: {
        at: STOPPED.getTime(),
        partway: true,
        reason: "refused",
        refusal: "sign-in",
      },
      of: "one refused partway, by when",
      said: true,
    },
    {
      finish: {
        error: {
          classification: "unknown",
          kind: "unknown",
          message: "Not found",
          noModel: true,
        },
        finishedAt: STOPPED,
        finishReason: "error",
        synthetic: true,
      },
      how: { at: DUE, reason: "refused", refusal: "model" },
      of: "one whose model isn't there",
    },
    {
      finish: { finishedAt: STOPPED, finishReason: "stop" },
      how: undefined,
      of: "one that finished",
      said: true,
    },
  ])("reads $of", async ({ finish, how, said }) => {
    const { chatId } = await chatWith(finish, { said });
    expect((await lastScheduledRun(chatId, atRest)).stopped).toEqual(how);
  });

  it("is none once the person has written, and none for a run they stopped", async () => {
    const answered = await chatWith(refused);
    (
      await ChatWrites.saveMessageWithParts(
        userMessage(answered.sessionId, {
          state: "done",
          text: "Never mind",
          type: "text",
        }),
        answered.chatId,
      )
    )._unsafeUnwrap();
    const stopped = await chatWith({
      error: { ...aborted, reason: "timeout" },
      finishedAt: STOPPED,
      finishReason: "aborted",
    });
    expect(
      (await lastScheduledRun(stopped.chatId, atRest)).stopped,
    ).toBeDefined();
    (
      await ChatWrites.stopped(
        stopped.chatId,
        stopped.sessionId,
        "person",
        STOPPED,
      )
    )._unsafeUnwrap();
    for (const { chatId } of [answered, stopped]) {
      expect((await lastScheduledRun(chatId, atRest)).stopped).toBeUndefined();
    }
  });

  it("is none while the chat works or has a card up, though its turn has no end", async () => {
    const asking = await chatWith();
    await recordAsk(
      { ...asking, signal: undefined },
      "folder",
      "/Users/me/Pantry",
    );
    expect(
      (await lastScheduledRun(asking.chatId, atRest)).stopped,
    ).toBeUndefined();

    const { chatId } = await chatWith();
    expect((await lastScheduledRun(chatId, atRest)).stopped).toBeDefined();
    expect(
      (await lastScheduledRun(chatId, () => Promise.resolve(true))).stopped,
    ).toBeUndefined();
  });

  it("looks for missed runs from a crashed run's own time, not from the launch that found it", async () => {
    const { chatId } = await chatWith({
      error: { ...aborted, appClosed: true, reason: "unknown" },
      finishedAt: LAUNCHED,
      finishReason: "aborted",
    });
    expect((await lastScheduledRun(chatId, atRest)).over).toBe(
      STARTED.getTime(),
    );
  });
});
