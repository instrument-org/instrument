import { type WindowTab } from "@/shared/window/window-tab";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { GroupRowLines } from "./group-row-lines";
import { RowSourcesContext } from "./row-half";
import { chatHref, newChatHref } from "@/shared/window/window-href";

// Every query stays pending, and nothing is called.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const WORDS = "Make me a page";

const DRAFT_TAB: WindowTab = {
  group: "group:a",
  href: newChatHref("draft-1"),
  id: "screen-1",
  kind: "screen",
};

function renderRow(tabs: readonly [WindowTab, ...WindowTab[]]) {
  renderWithProviders(
    <RowSourcesContext
      value={{
        chats: [],
        drafts: [{ createdAt: 0, id: "draft-1", updatedAt: 0, words: WORDS }],
      }}
    >
      <GroupRowLines
        chatTitles={new Map()}
        isOnScreen={false}
        name="Make a page"
        sides={[{ tabs, up: tabs[0] }]}
      />
    </RowSourcesContext>,
  );
  return screen.getByText("Make a page");
}

describe("a named group's row", () => {
  it("is one line, its name alone, for the one new chat in it", () => {
    renderRow([DRAFT_TAB]);
    const lines = [...document.querySelectorAll("[data-row-half] > div")].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(["Make a page"]);
  });

  it("keeps the name as a chip under the title once the group has more", () => {
    renderRow([
      DRAFT_TAB,
      { group: "group:a", href: newChatHref(), id: "screen-2", kind: "screen" },
    ]);
    const [first] = document.querySelectorAll("[data-row-half] > div");
    expect(first?.textContent).toBe(WORDS);
  });
});

describe("a chat's row", () => {
  const id = ChatIdSchema.parse("2026-09-16-plan-the-garden");
  const tab: WindowTab = {
    group: "group:a",
    href: chatHref(id),
    id: "screen-1",
    kind: "screen",
  };
  const chat = (status: Chat["status"]): Chat => ({
    archived: false,
    firstAsk: "Plan the garden",
    holds: { apps: [], files: [], sites: [] },
    id,
    lastUserMessageAt: 0,
    messageCount: 0,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status,
    title: "Plan the garden layout",
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  });

  it.each([
    ["failed", true],
    ["limited", true],
    ["idle", false],
  ] as const)(
    "of a %s chat wears the stopped bubble: %s",
    (status, stopped) => {
      renderWithProviders(
        <RowSourcesContext value={{ chats: [chat(status)], drafts: [] }}>
          <GroupRowLines
            chatTitles={new Map()}
            isOnScreen={false}
            sides={[{ tabs: [tab], up: tab }]}
          />
        </RowSourcesContext>,
      );
      expect(document.querySelector("[data-chat-stopped]") !== null).toBe(
        stopped,
      );
    },
  );
});

describe("a group of two chats", () => {
  const leadId = ChatIdSchema.parse("2026-09-16-plan-the-garden");
  const otherId = ChatIdSchema.parse("2026-09-17-order-the-seeds");
  const tabOf = (id: typeof leadId, n: number): WindowTab => ({
    group: "group:a",
    href: chatHref(id),
    id: `screen-${n}`,
    kind: "screen",
  });
  const chat = (id: typeof leadId, state: Partial<Chat>): Chat => ({
    archived: false,
    firstAsk: "Plan the garden",
    holds: { apps: [], files: [], sites: [] },
    id,
    lastUserMessageAt: 0,
    messageCount: 0,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title: id,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
    ...state,
  });
  const atWork = { status: "working", working: true } as const;

  it.each<
    [string, Partial<Chat>, Partial<Chat>, { dots: number; spinners: number }]
  >([
    ["the other at work", {}, atWork, { dots: 0, spinners: 1 }],
    ["the other unread", {}, { unread: true }, { dots: 1, spinners: 0 }],
    [
      "the other at work and unread",
      {},
      { ...atWork, unread: true },
      { dots: 1, spinners: 1 },
    ],
    [
      "the other asking",
      {},
      { status: "waiting", working: true },
      { dots: 0, spinners: 0 },
    ],
    ["the lead at work", atWork, {}, { dots: 0, spinners: 1 }],
    ["both at work", atWork, atWork, { dots: 0, spinners: 1 }],
  ])(
    "with %s: the dot is for unread alone, and one spinner stands for work",
    (_, lead, other, expected) => {
      const tabs = [tabOf(leadId, 1), tabOf(otherId, 2)] as const;
      renderWithProviders(
        <RowSourcesContext
          value={{
            chats: [chat(leadId, lead), chat(otherId, other)],
            drafts: [],
          }}
        >
          <GroupRowLines
            chatTitles={new Map()}
            isOnScreen={false}
            sides={[{ tabs, up: tabs[0] }]}
          />
        </RowSourcesContext>,
      );
      expect({
        dots: document.querySelectorAll('[data-chat-mark="unread"]').length,
        spinners: document.querySelectorAll("[data-chat-working]").length,
      }).toEqual(expected);
    },
  );
});
