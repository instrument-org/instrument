import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { untoldEdits } from "./untold-edits";

const partId = StoreId.newPartId();
const at = new Date(0);

const edited = (
  fence: number,
  body = "Hi Dana",
): SessionMessageDataPart.EditedMessage => ({
  body,
  card: { fence, partId },
  kind: "email",
  to: "Dana <dana@example.com>",
});

const tick = (item: string, checked = true) => ({
  at,
  checked,
  item,
  part: partId,
  written: false,
});

/** A message of the person's with one note on it. */
function sentWith(
  note: Pick<SessionMessagePart.DataPart, "data" | "type">,
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const sessionId = StoreId.newSessionId();
  return {
    id,
    metadata: { createdAt: at, sessionId },
    parts: [
      {
        ...note,
        metadata: {
          createdAt: at,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        // `Pick` over the union loses which data goes with which type.
      } as SessionMessagePart.DataPart,
    ],
    role: "user",
  };
}

const fences = (
  cardEdits: SessionMessageDataPart.EditedMessage[],
  messages: SessionMessage.WithParts[],
) =>
  untoldEdits({ cardEdits, messages, ticks: [] }).cards.map(
    ({ card }) => card.fence,
  );

describe("untoldEdits", () => {
  it("leaves out a card as last told, until its words change again", () => {
    const told = [
      sentWith({
        data: { editedMessages: [edited(0)], screen: "conversation" },
        type: "data-viewContext",
      }),
    ];
    expect(fences([edited(0), edited(1)], told)).toEqual([1]);
    expect(fences([edited(0, "Hello"), edited(1)], told)).toEqual([0, 1]);
  });

  it("names a card whose button took the edit as taken, until its words change", () => {
    const messages = [
      sentWith({
        data: { editedMessages: [edited(1)], screen: "conversation" },
        type: "data-viewContext",
      }),
      sentWith({
        data: {
          action: "Compose draft",
          messages: [
            {
              ...edited(0),
              kind: "email",
              card: { fence: 0, messageId: StoreId.newMessageId(), partId },
            },
          ],
        },
        type: "data-messageAction",
      }),
    ];
    const read = (first: SessionMessageDataPart.EditedMessage) =>
      untoldEdits({ cardEdits: [first, edited(1)], messages, ticks: [] });
    // The second was told and never pressed, so it still stands unsent.
    expect(read(edited(0))).toMatchObject({
      cards: [],
      taken: [{ fence: 0, partId }],
    });
    expect(read(edited(0, "Hello"))).toMatchObject({
      cards: [{ body: "Hello" }],
      taken: [],
    });
  });

  it("names a told tick once it is undone, and never one left out of a message", () => {
    const { at: _at, written: _written, ...left } = tick("Order the cake");
    const messages = [
      sentWith({
        data: {
          items: [{ checked: true, item: "Book the venue", part: partId }],
        },
        type: "data-checklistTicks",
      }),
      sentWith({
        data: { screen: "conversation", ticksLeftOut: [left] },
        type: "data-viewContext",
      }),
    ];
    expect(
      untoldEdits({
        cardEdits: [],
        messages,
        ticks: [tick("Book the venue", false), tick("Order the cake")],
      }).ticks,
    ).toEqual([{ checked: false, item: "Book the venue", part: partId }]);
  });

  it("leaves the ticks of a list to answer to its own button", () => {
    const id = StoreId.newMessageId();
    const sessionId = StoreId.newSessionId();
    const reply: SessionMessage.WithParts = {
      id,
      metadata: {
        createdAt: at,
        finishReason: "stop",
        modelId: "test-model",
        providerId: "test-provider",
        sessionId,
      },
      parts: [
        {
          metadata: { createdAt: at, id: partId, messageId: id, sessionId },
          text: "Here.\n\n```decide\nbutton: Archive these\n- [ ] Tax scans\n```",
          type: "text",
        },
      ],
      role: "assistant",
    };
    expect(
      untoldEdits({
        cardEdits: [],
        messages: [reply],
        ticks: [tick("Tax scans")],
      }).ticks,
    ).toEqual([]);
  });
});
