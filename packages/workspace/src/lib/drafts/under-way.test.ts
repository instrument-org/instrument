import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { type AgentNews, onAgentNews } from "../agent-news";
import { type DraftMessage } from "./send";
import {
  draftsUnderWayIn,
  forgetDraft,
  noteDraftWritten,
  sendingDraft,
  settleDraftsAfterTurn,
} from "./under-way";

/** The messages the chat's records hold of its drafts, by draft id. */
const stored = vi.hoisted(() => ({
  messages: new Map<string, unknown>(),
  read: undefined as (() => Promise<void>) | undefined,
}));
vi.mock(import("./send"), async (importOriginal) => ({
  ...(await importOriginal()),
  draftMessagesIn: async () => {
    await stored.read?.();
    // A map of what the test put in it, which is all messages.
    return stored.messages as Map<string, DraftMessage>;
  },
}));

const CHAT = ChatIdSchema.parse("2026-11-26-quiet-dishwashers");
const OWN = StoreId.newSessionId();
const TASK = StoreId.newSessionId();

const news: AgentNews[] = [];
const stopHearing = onAgentNews((told) => news.push(told));

afterEach(() => {
  for (const id of draftsUnderWayIn(CHAT)) {
    forgetDraft(id);
  }
  stored.messages.clear();
  stored.read = undefined;
  news.length = 0;
});

const written = (id: string, sessionId = OWN) => {
  noteDraftWritten(id, CHAT, {
    links: [],
    messageId: StoreId.newMessageId(),
    sessionId,
  });
  news.length = 0;
};

const standing = (isUnanswered: boolean): DraftMessage => ({
  isUnanswered,
  sessionId: OWN,
});

const ended = { chatId: CHAT, sessionId: OWN, takesBack: false };

describe("a turn's end", () => {
  it.each([
    [
      "finishes a draft whose turn ended unanswered, with no take-back asked",
      { message: standing(true), takesBack: false, then: "answered" },
    ],
    [
      "leaves a draft a Stop is taking back to the take-back",
      { message: standing(true), takesBack: true, then: "under way" },
    ],
    [
      "finishes a draft a take-back Stop reached once answered",
      { message: standing(false), takesBack: true, then: "answered" },
    ],
    [
      "gives back a draft whose message was taken back",
      { message: undefined, takesBack: false, then: "taken back" },
    ],
  ])("%s", async (_name, { message, takesBack, then }) => {
    written("a");
    if (message) {
      stored.messages.set("a", message);
    }

    const answered = await settleDraftsAfterTurn({ ...ended, takesBack });

    expect({
      answered,
      takenBack: news,
      underWay: draftsUnderWayIn(CHAT),
    }).toEqual({
      answered: then === "answered" ? ["a"] : [],
      takenBack:
        then === "taken back"
          ? [{ chatId: CHAT, draft: "a", type: "messageTakenBack" }]
          : [],
      underWay: then === "under way" ? ["a"] : [],
    });
  });

  it("leaves a draft written into another session, and one being sent", async () => {
    written("task's", TASK);
    let sent: () => void = () => undefined;
    const sending = sendingDraft(
      "sending",
      CHAT,
      () =>
        new Promise<void>((resolve) => {
          sent = resolve;
        }),
    );

    expect(await settleDraftsAfterTurn(ended)).toEqual([]);

    expect(draftsUnderWayIn(CHAT)).toEqual(["task's", "sending"]);
    expect(news).toEqual([]);
    sent();
    await sending;
  });

  it("leaves a draft sent again while the records were read", async () => {
    written("a");
    stored.read = () => {
      forgetDraft("a");
      written("a");
      return Promise.resolve();
    };

    expect(await settleDraftsAfterTurn(ended)).toEqual([]);

    expect(draftsUnderWayIn(CHAT)).toEqual(["a"]);
    expect(news).toEqual([]);
  });
});

it("has no send under way once it fails", async () => {
  await expect(
    sendingDraft("a", CHAT, () => Promise.reject(new Error("no model"))),
  ).rejects.toThrow("no model");

  expect(draftsUnderWayIn(CHAT)).toEqual([]);
  stopHearing();
});
