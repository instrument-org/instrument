import { describe, expect, it } from "vitest";

import { STOPPED_TOOL_CALL_ERROR_TEXT } from "../constants";
import { SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { MESSAGES_DONE_KEY } from "./message-card-sends";
import { cardNewsOn, messageCardStates } from "./message-card-states";

const at = new Date("2026-12-30T10:00:00Z");
const sessionId = StoreId.newSessionId();
const cardPart = StoreId.PartSchema.parse("prt_01M0000000000000000000000C");
const cardMessage = StoreId.newMessageId();
const pressId = StoreId.newMessageId();

const meta = (messageId: StoreId.Message, id = StoreId.newPartId()) => ({
  createdAt: at,
  id,
  messageId,
  sessionId,
});

/** The reply with the card, marked done for a press, by default the second message's, or not. */
const card = (isDone = false, asked = pressId, after = 1500) =>
  reply({
    id: cardMessage,
    parts: [
      {
        metadata: {
          ...meta(cardMessage, cardPart),
          ...(isDone && {
            [MESSAGES_DONE_KEY]: [
              {
                as: "Sent",
                asked,
                at: new Date(at.getTime() + after).toISOString(),
                fence: 0,
              },
            ],
          }),
        },
        text: "Here it is.",
        type: "text",
      },
    ],
  });

function reply({
  error,
  id = StoreId.newMessageId(),
  parts = [],
}: {
  error?: SessionMessage.Assistant["metadata"]["error"];
  id?: StoreId.Message;
  parts?: SessionMessagePart.Type[];
} = {}): SessionMessage.WithParts {
  return {
    id,
    metadata: {
      createdAt: at,
      ...(error && { error }),
      finishReason: error ? "aborted" : "stop",
      modelId: "test-model",
      providerId: "test-provider",
      sessionId,
    },
    parts,
    role: "assistant",
  };
}

function press(id = pressId, done?: { as: string }): SessionMessage.WithParts {
  return {
    id,
    metadata: { createdAt: at, sessionId },
    parts: [
      { metadata: meta(id), text: "Send now", type: "text" },
      {
        data: {
          action: "Send now",
          messages: [
            {
              body: "Could we move it to Friday?",
              card: { fence: 0, messageId: cardMessage, partId: cardPart },
              ...(done && { done }),
              kind: "email",
              to: "Dana <dana@example.com>",
            },
          ],
        },
        metadata: meta(id),
        type: "data-messageAction",
      },
    ],
    role: "user",
  };
}

function typed(text: string): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: { createdAt: at, sessionId },
    parts: [{ metadata: meta(id), text, type: "text" }],
    role: "user",
  };
}

const stopped = (reason: SessionMessage.AbortReason = "manual") =>
  reply({ error: { kind: "aborted", message: "Aborted", reason } });

/** The place of each message told that the press was stopped, each a second after the last. */
function toldOn(written: SessionMessage.WithParts[]): number[] {
  const messages = written.map((message, index) => ({
    ...message,
    metadata: {
      ...message.metadata,
      createdAt: new Date(at.getTime() + index * 1000),
    },
    // Spreading the union loses which metadata goes with which role.
  })) as SessionMessage.WithParts[];
  const told: number[] = [];
  SessionMessage.toUIMessages(messages, {
    cardStates: messageCardStates({ messages }),
    onNote: ({ carriedOn, text }) => {
      if (text.includes("cancels that press")) {
        told.push(messages.findIndex(({ id }) => id === carriedOn));
      }
    },
  });
  return told;
}

describe("a press on a message card the person stopped", () => {
  it("is called off on their next message, and only there", () => {
    expect(
      toldOn([
        card(),
        press(),
        stopped(),
        typed("What soup feeds eight?"),
        reply(),
        typed("Thanks"),
      ]),
    ).toEqual([3]);
  });

  it("is called off when the stop landed on a call it was making", () => {
    const id = StoreId.newMessageId();
    const call = {
      errorText: STOPPED_TOOL_CALL_ERROR_TEXT,
      input: { command: "instrument app gmail" },
      metadata: meta(id),
      state: "output-error",
      toolCallId: StoreId.ToolCallSchema.parse("call_1"),
      type: "tool-bash",
      // The bash call's input has more than this test reads.
    } as unknown as SessionMessagePart.Type;
    expect(
      toldOn([
        card(),
        press(),
        reply({ id, parts: [call] }),
        typed("What soup feeds eight?"),
      ]),
    ).toEqual([3]);
  });

  it.each([
    ["it was done first", [card(true), press(), stopped(), typed("Thanks")]],
    [
      "it was tried again and finished",
      [card(), press(), stopped(), reply(), typed("Thanks")],
    ],
    [
      "a newer message took over rather than Stop",
      [card(), press(), stopped("superseded"), typed("Use Friday the 8th")],
    ],
    [
      "they press it again",
      [card(), press(), stopped(), press(StoreId.newMessageId())],
    ],
  ])("still stands when %s", (_when, messages) => {
    expect(toldOn(messages)).toEqual([]);
  });
});

describe("what came of each press on a message card", () => {
  const second = StoreId.newMessageId();
  /** What each press came to, its messages a second apart. */
  const came = (
    written: SessionMessage.WithParts[],
    stops: readonly number[] = [],
  ) => {
    const later = (index: number) => new Date(at.getTime() + index * 1000);
    const messages = written.map((message, index) => ({
      ...message,
      metadata: { ...message.metadata, createdAt: later(index) },
      // Spreading the union loses which metadata goes with which role.
    })) as SessionMessage.WithParts[];
    return messageCardStates({
      messages,
      stops: stops.map(later),
    }).cards.flatMap(({ presses }) =>
      presses.map(({ as, at: when, press: id, state }) => [
        id === pressId ? "first" : "second",
        state,
        ...(as === undefined ? [] : [as, when === undefined ? "?" : "timed"]),
      ]),
    );
  };

  it("is what its mark says, and nothing where the turn ended without one", () => {
    expect(came([card(true), press(), reply()])).toEqual([
      ["first", "done", "Sent", "timed"],
    ]);
    expect(came([card(), press(), reply()])).toEqual([["first", "over"]]);
    expect(came([card(), press()])).toEqual([["first", "sending"]]);
  });

  it("is read from the next press once that one's mark has taken its place", () => {
    const next = press(second, { as: "Drafted" });
    expect(
      came([card(true, second, 3500), press(), reply(), next, reply()]),
    ).toEqual([
      ["first", "done", "Drafted", "?"],
      ["second", "done", "Sent", "timed"],
    ]);
  });

  it("is not a mark the press before it left standing", () => {
    const third = press(StoreId.newMessageId(), { as: "Sent" });
    expect(
      came([
        card(true),
        press(),
        reply(),
        press(second, { as: "Sent" }),
        reply(),
        third,
      ]),
    ).toEqual([
      ["first", "done", "Sent", "timed"],
      ["second", "over"],
      ["second", "sending"],
    ]);
  });

  it("stays stopped after it is pressed again", () => {
    expect(came([card(), press(), press(second)], [1.5])).toEqual([
      ["first", "stopped"],
      ["second", "sending"],
    ]);
  });
});

describe("an edit the agent is told of", () => {
  it("is news once, and again only once the card reads differently", () => {
    const messages = ["Hi Dana", "Hi Dana", "Hello Dana"].map((body, index) => {
      const id = StoreId.newMessageId();
      return {
        id,
        metadata: { createdAt: new Date(at.getTime() + index), sessionId },
        parts: [
          {
            data: {
              editedMessages: [
                {
                  body,
                  card: { fence: 0, partId: cardPart },
                  kind: "email" as const,
                },
              ],
              screen: "conversation" as const,
            },
            metadata: meta(id),
            type: "data-viewContext" as const,
          },
        ],
        role: "user" as const,
      };
    });
    const states = messageCardStates({ messages });
    expect(
      messages.map(({ id }) => cardNewsOn(states, id).edits.length),
    ).toEqual([1, 0, 1]);
  });
});

describe("a press held while the person has the page", () => {
  const takeover = (stage: "returned" | "taken"): SessionMessage.WithParts => {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: { createdAt: at, sessionId },
      parts: [
        {
          data: {
            page: { title: "Checkout", url: "https://shop.example/checkout" },
            stage,
            tab: "tab_1",
          },
          metadata: meta(id),
          type: "data-pageTakeover",
        },
      ],
      role: "user",
    };
  };
  const held = [card(), press(), stopped(), takeover("taken")];

  it("is not called off, and goes on once they give the page back", () => {
    expect(toldOn(held)).toEqual([]);
    expect(toldOn([...held, takeover("returned"), typed("ok")])).toEqual([]);
  });

  it("is called off by what they say in place of giving it back", () => {
    expect(toldOn([...held, typed("never mind")])).toEqual([4]);
  });
});
