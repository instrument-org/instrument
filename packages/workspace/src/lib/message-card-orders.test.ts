import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { type MessageCardEdit } from "../schemas/message-card-edit";
import { SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { messageDone } from "./capabilities/message";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { saveNote } from "./chat/wake-queue";
import { ensureChatSession } from "./create-session";
import { messageCardStates } from "./message-card-states";
import { newMessage } from "./new-message";
import { workspacePlaces } from "./workspace-places";

const modelURI = AIGatewayModelURI.Schema.parse(
  "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
);

const WRITTEN = "The full kitchen comes to $4,800.";
const FIXED = "The full kitchen comes to $8,400.";
const REPLY = `Here it is.\n\n\`\`\`message\n---\nmessage: email\nfrom:\n- jo@studio.example\n- jo@home.example\nto: Dana <dana@example.com>\nsubject: Your quote\n---\n${WRITTEN}\n\`\`\``;
const CANCELED = "cancels that press";

const words = (body: string, from?: string) => ({
  body,
  ...(from !== undefined && { from }),
  kind: "email" as const,
  subject: "Your quote",
  to: "Dana <dana@example.com>",
});

let chats = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * A chat whose last reply holds one email card, and what the person and the
 * agent then do with it, each a second after the last, through the calls the
 * app makes.
 */
async function chatWithCard() {
  chats += 1;
  const { chatId, services } = createMockChatConfig(
    ChatIdSchema.parse(`message-card-orders-${String(chats)}`),
  );
  await writeWorkspaceRecord(workspacePlaces().rootDir);
  const sessionId = (await ensureChatSession(chatId))._unsafeUnwrap().id;
  const cardMessage = StoreId.newMessageId();
  const cardPart = StoreId.newPartId();
  const card = { fence: 0, partId: cardPart };
  const tick = () => {
    vi.setSystemTime(Date.now() + 1000);
    return new Date();
  };

  /** A reply of the agent's; one that asks ends its turn on the card. */
  const replies = async ({
    asks,
    error,
    id = StoreId.newMessageId(),
    partId = StoreId.newPartId(),
    text,
  }: {
    asks?: StoreId.Part;
    error?: SessionMessage.Assistant["metadata"]["error"];
    id?: StoreId.Message;
    partId?: StoreId.Part;
    text?: string;
  } = {}) => {
    const createdAt = tick();
    const at = { createdAt, messageId: id, sessionId };
    (
      await ChatWrites.saveMessageWithParts(
        {
          id,
          metadata: {
            createdAt,
            ...(error && { error }),
            finishedAt: createdAt,
            finishReason: asks ? "tool-calls" : error ? "aborted" : "stop",
            modelId: "m",
            providerId: "p",
            sessionId,
          },
          parts: [
            ...(text === undefined
              ? []
              : [
                  {
                    metadata: { ...at, id: partId },
                    state: "done" as const,
                    text,
                    type: "text" as const,
                  },
                ]),
            ...(asks
              ? [
                  {
                    input: {
                      explanation: "Asking which address",
                      questions: [
                        {
                          choices: ["jo@studio.example", "jo@home.example"],
                          question: "Which address should this go from?",
                        },
                      ],
                    },
                    metadata: { ...at, endedAt: createdAt, id: asks },
                    output: { asked: true as const },
                    state: "output-available" as const,
                    toolCallId: StoreId.ToolCallSchema.parse(`call_${asks}`),
                    type: "tool-choose" as const,
                  },
                ]
              : []),
          ],
          role: "assistant",
          // The question's input has more forms than this test writes.
        } as SessionMessage.WithParts,
        chatId,
      )
    )._unsafeUnwrap();
  };

  const sends = async (
    prompt: string,
    {
      readsAccounts = true,
      ...more
    }: {
      messageAction?: SessionMessageDataPart.MessageActionDataPart;
      /** False writes the message as a build from before cards named an account. */
      readsAccounts?: boolean;
    } = {},
  ) => {
    tick();
    const message = (
      await newMessage({
        chatId,
        modelURI,
        prompt,
        services,
        sessionId,
        ...more,
      })
    )._unsafeUnwrap();
    if (!message || !("role" in message)) {
      throw new Error("expected a message");
    }
    for (const part of readsAccounts ? [] : message.parts) {
      if (part.type === "data-viewContext") {
        part.data.editedMessages = part.data.editedMessages?.map(
          ({ from: _from, ...edited }) => edited,
        );
      }
    }
    (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    return message.id;
  };

  await replies({ id: cardMessage, partId: cardPart, text: REPLY });

  return {
    /** Clicks an answer on the question the agent asked in `partId`. */
    answers: async (partId: StoreId.Part) => {
      tick();
      const message = await saveNote(
        chatId,
        sessionId,
        {
          data: {
            answer: { replies: [{ picked: ["jo@studio.example"] }] },
            ask: "ask_1",
            partId,
            questions: ["Which address should this go from?"],
          },
          type: "data-questionAnswer",
        },
        { services },
      );
      return message.id;
    },
    edits: async (body: string | undefined, from?: string) => {
      tick();
      const edit: MessageCardEdit = {
        card,
        ...(body !== undefined && { words: words(body, from) }),
      };
      (await ChatWrites.cardEdit(chatId, sessionId, edit))._unsafeUnwrap();
    },
    /** The card's edits the next message is the first to tell of. */
    goingAlong: async () => {
      const at = { chatId, sessionId };
      return messageCardStates(
        (await ChatReads.history(at))._unsafeUnwrap(),
      ).untold((await ChatReads.cardEdits(at))._unsafeUnwrap());
    },
    /** What the model reads of each message, by its id. */
    heard: async () => {
      const history = (
        await ChatReads.history({ chatId, sessionId })
      )._unsafeUnwrap();
      const read = SessionMessage.toUIMessages(history.messages, {
        cardStates: messageCardStates(history),
      });
      return (id: StoreId.Message) =>
        (
          read[history.messages.findIndex((message) => message.id === id)]
            ?.parts ?? []
        )
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
    },
    marks: (as: string, which = `${cardPart}:0`) => {
      tick();
      return messageDone.run({ as, card: which }, {
        chatId,
        sessionId,
        // The command reads nothing else of its context.
      } as Parameters<typeof messageDone.run>[1]);
    },
    presses: (body: string) =>
      sends("Send now", {
        messageAction: {
          action: "Send now",
          messages: [
            {
              ...words(body),
              card: { ...card, messageId: cardMessage },
            },
          ],
        },
      }),
    replies,
    sends,
    states: async () =>
      messageCardStates(
        (await ChatReads.history({ chatId, sessionId }))._unsafeUnwrap(),
      ).cards,
    /** Stop, as the record it writes and nothing on a reply. */
    stops: async () => {
      const at = tick();
      (
        await ChatWrites.stopped(chatId, sessionId, "person", at, {
          endsTurn: false,
        })
      )._unsafeUnwrap();
    },
    /** A background task's report, which wakes the chat. */
    wakes: async () => {
      tick();
      const message = await saveNote(
        chatId,
        sessionId,
        {
          data: {
            by: "schedule",
            due: 0,
            name: "Weather",
            timeZone: "UTC",
          },
          type: "data-scheduledRun",
        },
        { services },
      );
      return message.id;
    },
  };
}

describe("what the agent hears of a message card after its button is pressed", () => {
  it("hears an edit made while its question waits with a clicked answer, over the press's words", async () => {
    const chat = await chatWithCard();
    const question = StoreId.newPartId();
    await chat.presses(WRITTEN);
    await chat.replies({ asks: question });
    await chat.edits(FIXED);
    const answer = await chat.answers(question);

    const heard = (await chat.heard())(answer);
    expect(heard).toContain(FIXED);
    expect(heard).toContain("replace the ones from the press");
  });

  it("hears an edit typed past its question as replacing the press's words", async () => {
    const chat = await chatWithCard();
    await chat.presses(WRITTEN);
    await chat.replies({ asks: StoreId.newPartId() });
    await chat.edits(FIXED);
    const answer = await chat.sends("the studio one");

    const heard = (await chat.heard())(answer);
    expect(heard).toContain(FIXED);
    expect(heard).toContain("replace the ones from the press");
    expect(heard).not.toContain("hasn't sent it");
  });

  it("hears that an edit it was told of was put back", async () => {
    const chat = await chatWithCard();
    await chat.edits(FIXED);
    const first = await chat.sends("is it too long?");
    await chat.replies({ text: "No." });
    await chat.edits(undefined);
    const second = await chat.sends("send it");

    const heard = await chat.heard();
    expect(heard(first)).toContain(FIXED);
    expect(heard(second)).toContain(WRITTEN);
    expect(heard(second)).not.toContain(FIXED);
  });

  it("hears that another account was picked, and nothing of an edit from a build that read none", async () => {
    const chat = await chatWithCard();
    await chat.edits(WRITTEN);
    expect(await chat.goingAlong()).toEqual([]);
    const first = await chat.sends("is it too long?");
    await chat.replies({ text: "No." });
    await chat.edits(WRITTEN, "jo@home.example");
    const second = await chat.sends("send it");

    const heard = await chat.heard();
    expect(heard(first)).not.toContain(WRITTEN);
    expect(heard(second)).toContain("From: jo@home.example");
  });

  it("hears nothing of the account a build that read none left off a press", async () => {
    const chat = await chatWithCard();
    await chat.presses(WRITTEN);
    await chat.replies({ text: "I can't reach Gmail." });
    await chat.edits(WRITTEN, "jo@studio.example");
    const next = await chat.sends("try again");

    expect((await chat.heard())(next)).not.toContain("From:");
  });

  it("hears once of an edit that a build that read no account told it of", async () => {
    const chat = await chatWithCard();
    await chat.edits(FIXED);
    const first = await chat.sends("is it too long?", { readsAccounts: false });
    await chat.replies({ text: "No." });
    const second = await chat.sends("send it");

    const heard = await chat.heard();
    expect(heard(first)).toContain(FIXED);
    expect(heard(second)).not.toContain(FIXED);
  });

  it("hears that a Stop after the answer cancels the press", async () => {
    const chat = await chatWithCard();
    const question = StoreId.newPartId();
    await chat.presses(WRITTEN);
    await chat.replies({ asks: question });
    await chat.answers(question);
    await chat.replies({
      error: { kind: "aborted", message: "Aborted", reason: "manual" },
    });
    const next = await chat.sends("what soup feeds eight?");

    expect((await chat.heard())(next)).toContain(CANCELED);
  });

  it("hears that a Stop while its question waits cancels the press, and still does after a later Stop", async () => {
    const chat = await chatWithCard();
    await chat.presses(WRITTEN);
    await chat.replies({ asks: StoreId.newPartId() });
    await chat.stops();
    const next = await chat.sends("what soup feeds eight?");
    const before = (await chat.heard())(next);
    expect(before).toContain(CANCELED);

    await chat.replies();
    await chat.sends("and dessert?");
    await chat.stops();
    const last = await chat.sends("thanks");
    const heard = await chat.heard();
    expect(heard(next)).toBe(before);
    expect(heard(last)).not.toContain(CANCELED);
  });

  it("hears that a Stop cancels a press the person typed past", async () => {
    const chat = await chatWithCard();
    await chat.presses(WRITTEN);
    const typed = await chat.sends("also, is Friday a holiday?");
    await chat.replies({
      error: { kind: "aborted", message: "Aborted", reason: "manual" },
    });
    const next = await chat.sends("what soup feeds eight?");

    const heard = await chat.heard();
    expect(heard(typed)).not.toContain(CANCELED);
    expect(heard(next)).toContain(CANCELED);
  });

  it("keeps a cancel it was told of once the card is sent after all", async () => {
    const chat = await chatWithCard();
    await chat.presses(WRITTEN);
    await chat.replies({
      error: { kind: "aborted", message: "Aborted", reason: "manual" },
    });
    const next = await chat.sends("hold on, is Friday a holiday?");
    const before = (await chat.heard())(next);
    expect(before).toContain(CANCELED);

    await chat.replies();
    await chat.sends("it isn't, go ahead and send it");
    await chat.marks("Sent");
    expect((await chat.heard())(next)).toBe(before);
  });

  it("is on the card again once its question is answered, whatever turn ended meanwhile", async () => {
    const chat = await chatWithCard();
    const question = StoreId.newPartId();
    await chat.presses(WRITTEN);
    expect(await chat.states()).toMatchObject([{ state: "sending" }]);
    await chat.replies({ asks: question });
    await chat.wakes();
    await chat.replies({ text: "It is sunny." });
    expect(await chat.states()).toMatchObject([
      { resumes: false, state: "waiting" },
    ]);
    await chat.answers(question);
    expect(await chat.states()).toMatchObject([{ state: "sending" }]);
  });

  it("is on a stopped card again when the same turn is tried again, and not when a message follows", async () => {
    const chat = await chatWithCard();
    await chat.presses(WRITTEN);
    await chat.stops();
    expect(await chat.states()).toMatchObject([
      { resumes: true, state: "stopped" },
    ]);
    await chat.sends("what soup feeds eight?");
    await chat.replies({ text: "Leek." });
    expect(await chat.states()).toMatchObject([
      { resumes: false, state: "stopped" },
    ]);
  });

  it("says on a sent card the words the agent was last told, whatever is edited after", async () => {
    const chat = await chatWithCard();
    const question = StoreId.newPartId();
    await chat.presses(WRITTEN);
    await chat.replies({ asks: question });
    await chat.edits(FIXED);
    await chat.answers(question);
    await chat.edits("Too late.");
    await chat.marks("Sent");
    expect(await chat.states()).toMatchObject([
      { state: "done", words: { body: FIXED } },
    ]);
    const next = await chat.sends("thanks");
    expect((await chat.heard())(next)).not.toContain("Too late.");
  });

  it("marks a card sent that the person asked for in words, with no press", async () => {
    const chat = await chatWithCard();
    await chat.sends("send it");
    expect(await chat.marks("Sent", "last")).toMatchObject({ already: false });
    expect(await chat.states()).toMatchObject([{ state: "done" }]);
  });
});
