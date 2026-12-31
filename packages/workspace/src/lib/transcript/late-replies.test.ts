import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { withoutLateWords } from "./late-replies";
import { type TranscriptMessage, type WrittenOn } from "./transcript-message";
import { turnsOf } from "./turns-of";

const sessionId = StoreId.newSessionId();
const STUDIO: WrittenOn = { device: "a", here: false, name: "Studio Mac" };
const HERE: WrittenOn = { device: "b", here: true, name: "MacBook" };

function message(
  role: "assistant" | "user",
  parts: Record<string, unknown>[],
  metadata: Record<string, unknown> = {},
  writtenOn?: WrittenOn,
): TranscriptMessage {
  const id = StoreId.newMessageId();
  const createdAt = new Date("2026-01-01T09:00:00Z");
  return {
    id,
    metadata: { createdAt, finishedAt: createdAt, sessionId, ...metadata },
    parts: parts.map((part) => ({
      ...part,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId: id,
        sessionId,
      },
    })),
    role,
    ...(writtenOn && { writtenOn }),
  } as unknown as TranscriptMessage;
}

const asked = (text = "Which plan is cheapest?") =>
  message("user", [{ text, type: "text" }], {}, HERE);
const reply = (
  text: string,
  on: WrittenOn,
  finishReason = "stop",
  parts: Record<string, unknown>[] = [],
) =>
  message(
    "assistant",
    [...parts, { state: "done", text, type: "text" }],
    { finishReason },
    on,
  );
/** What a computer asked to answer begins with; `standing` once it had heard of the one before. */
const notes = (on: WrittenOn, ask: string, standing?: string) =>
  message(
    "user",
    standing
      ? [
          {
            data: { computer: "Studio Mac", standing },
            type: "data-movedFrom",
          },
        ]
      : [],
    { turnAsk: ask },
    on,
  );
const wroteFile = {
  input: { command: "touch plan.md" },
  output: { exitCode: 0 },
  state: "output-available",
  toolCallId: "call_1",
  type: "tool-bash",
};

const words = (messages: TranscriptMessage[]) =>
  turnsOf(messages, { isRunning: false, sessionId }).map((turn) => ({
    late: turn.lateReplies?.map(({ on, turn: late }) => [
      on?.name,
      late.replies.length,
    ]),
    line: turn.computerLine,
    on: turn.answeredOn?.name,
    replies: turn.replies.length,
  }));

describe("two computers' replies to one message", () => {
  it.each(["working", undefined])(
    "keeps the one the message was moved to, with the other under it (heard of as %s)",
    (standing) => {
      expect(
        words([
          asked(),
          notes(STUDIO, "ask-1"),
          reply("The yearly one.", STUDIO),
          notes(HERE, "ask-2", standing),
          reply("Growth, by the year.", HERE),
        ]),
      ).toEqual([
        {
          late: [["Studio Mac", 1]],
          line: undefined,
          on: "MacBook",
          replies: 1,
        },
      ]);
    },
  );

  it("keeps the turn's id as the late reply comes, so nothing on screen moves", () => {
    const opener = asked();
    const [begins, own] = [notes(HERE, "ask-2"), reply("Growth.", HERE)];
    const idOf = (messages: TranscriptMessage[]) =>
      turnsOf(messages, { isRunning: false, sessionId }).map(({ id }) => id);
    expect(
      idOf([
        opener,
        notes(STUDIO, "ask-1"),
        reply("The yearly one.", STUDIO),
        begins,
        own,
      ]),
    ).toEqual(idOf([opener, begins, own]));
  });

  it("keeps a run started with Run here over the one that was asked first", () => {
    expect(
      words([
        asked(),
        message("user", [], {}, HERE),
        reply("Growth.", HERE),
        notes(STUDIO, "ask-1"),
        reply("The yearly one.", STUDIO),
      ]),
    ).toMatchObject([{ late: [["Studio Mac", 1]], on: "MacBook" }]);
  });

  it("leaves both in the chat where the person read the first and asked for another", () => {
    expect(
      words([
        asked(),
        reply("The yearly one.", STUDIO),
        notes(HERE, "ask-2", "finished"),
        reply("Growth.", HERE),
      ]),
    ).toMatchObject([
      { late: undefined, line: { computer: "Studio Mac", kind: "ranOn" } },
      { late: undefined, line: { computer: "MacBook", kind: "ranOn" } },
    ]);
  });

  // The computer began its last step before the follow-up reached it, so what
  // it says to the message before comes after the follow-up.
  it("keeps the answer to the message before a follow-up, which came after it", () => {
    const told = turnsOf(
      [
        asked(),
        notes(STUDIO, "ask-1"),
        reply("Looking.", STUDIO, "tool-calls"),
        asked("And for 500 a month?"),
        reply("The yearly one.", STUDIO),
        notes(STUDIO, "ask-2"),
        reply("Growth, at 500.", STUDIO),
      ],
      { isRunning: false, sessionId },
    );
    expect(told.flatMap(({ lateReplies }) => lateReplies ?? [])).toEqual([]);
    expect(told.flatMap(({ replies }) => replies)).toHaveLength(3);
  });

  it("names both where the first is still at work and this one never heard it had begun", () => {
    expect(
      words([
        asked(),
        notes(STUDIO, "ask-1"),
        reply("Looking.", STUDIO, "tool-calls"),
        notes(HERE, "ask-2"),
        reply("Growth.", HERE),
      ]),
    ).toMatchObject([
      { line: { computer: "Studio Mac", kind: "ranOn" } },
      { line: { computer: "MacBook", kind: "ranOn" } },
    ]);
  });
});

describe("what the model reads of a late reply", () => {
  const sent = (messages: TranscriptMessage[]) =>
    withoutLateWords(
      messages as SessionMessage.WithParts[],
      new Map(
        messages.flatMap(({ id, writtenOn }) =>
          writtenOn ? [[id, writtenOn.device]] : [],
        ),
      ),
    ).length;

  it("is nothing for words alone, and all of it once it did something", () => {
    const chat = (parts: Record<string, unknown>[] = []) => [
      asked(),
      notes(STUDIO, "ask-1"),
      reply("The yearly one.", STUDIO, "stop", parts),
      notes(HERE, "ask-2"),
      reply("Growth.", HERE),
      asked("And for 500 a month?"),
    ];
    expect(sent(chat())).toBe(4);
    expect(sent(chat([wroteFile]))).toBe(6);
  });
});
