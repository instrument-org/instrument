import { afterEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type LayoutRead } from "../../schemas/group-layout";
import { StoreId } from "../../schemas/store-id";
import { answerTabs } from "../../test/helpers/answer-tabs";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { ensureChatSession } from "../create-session";
import { saveNote, WAKE_LAYOUT_TIMEOUT_MS } from "./wake-queue";

const READ: LayoutRead = {
  layout: {
    focused: 0,
    group: { id: "group_a" },
    sides: [
      {
        tabs: [
          {
            address: "instrument://chat/this",
            id: "tab_chat",
            isThisChat: true,
            isUp: true,
            kind: "chat",
            title: "Prices",
          },
          {
            address: "https://example.com/",
            id: "tab_page",
            kind: "website",
            title: "Example",
          },
        ],
      },
    ],
  },
  movedIn: {},
  movedOut: {},
};

let stopWindow: (() => void) | undefined;

afterEach(() => {
  stopWindow?.();
  stopWindow = undefined;
});

/** A note that starts a turn in a chat, as the kinds of its parts, with `answer` for the app's tabs. */
async function wake(name: string, answer: Parameters<typeof answerTabs>[0]) {
  const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name));
  stopWindow = answerTabs(answer);
  const sessionId = (await ensureChatSession(chatId))._unsafeUnwrap().id;
  const message = await saveNote(
    chatId,
    sessionId,
    {
      data: {
        events: [
          {
            sessionId: StoreId.newSessionId(),
            status: "done",
            title: "Prices",
          },
        ],
      },
      type: "data-taskEvent",
    },
    { services },
  );
  return message.parts.map((part) => part.type);
}

describe("a wake that starts a turn", () => {
  it("asks the chat's window for its group and writes the layout it answers", async () => {
    const asked: unknown[] = [];
    const types = await wake("wake-layout-answered", (ask) => {
      asked.push(ask.action);
      return { read: READ };
    });
    expect(types).toEqual(["data-groupLayout", "data-taskEvent"]);
    expect(asked).toEqual([{ kind: "list" }]);
  });

  it("writes no layout when the window does not answer by the time the wake waits for it until", async () => {
    let deadline = 0;
    const askedFrom = Date.now();
    const types = await wake("wake-layout-unanswered", (ask) => {
      deadline = ask.deadline;
      return undefined;
    });
    expect(types).toEqual(["data-taskEvent"]);
    expect(deadline).toBeGreaterThanOrEqual(askedFrom + WAKE_LAYOUT_TIMEOUT_MS);
    expect(deadline).toBeLessThanOrEqual(Date.now() + WAKE_LAYOUT_TIMEOUT_MS);
  });

  it("writes no layout of a group no window shows", async () => {
    const types = await wake("wake-layout-no-window", () => ({
      read: { ...READ, layout: { ...READ.layout, outOfSight: "noWindow" } },
    }));
    expect(types).toEqual(["data-taskEvent"]);
  });
});
