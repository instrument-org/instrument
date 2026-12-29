import { type WindowTab } from "@/shared/window/window-tab";
import {
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { GroupRowLines } from "./group-row-lines";
import { rowSidesOfFileGroup } from "./other-computers";
import { type usePageCaptures } from "./page-capture-mark";
import { RowSourcesContext } from "./row-half";
import { chatHref, newChatHref } from "@/shared/window/window-href";

// Every query stays pending, and nothing is called.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

let captures: ReturnType<typeof usePageCaptures> = [];
vi.mock(import("./page-capture-mark"), async (original) => ({
  ...(await original()),
  usePageCaptures: () => captures,
}));

afterEach(() => {
  captures = [];
});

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

describe("another computer's row", () => {
  it("shows its page tabs while a page here uses the microphone", () => {
    captures = [
      {
        ask: null,
        blocked: null,
        devices: {},
        origin: "https://call.example",
        pausable: true,
        paused: false,
        refused: null,
        settings: { audio: "ask", video: "ask" },
        sharing: null,
        site: "call.example",
        system: null,
        targetId: browserTargetOf(StoreId.newTabId()),
        using: { audio: true, video: false },
      },
    ];
    const page = {
      kind: "page",
      title: "Garden plans",
      url: "https://garden.example/plans",
    } as const;
    const sides = rowSidesOfFileGroup({
      id: "group:b",
      sides: [{ tabs: [page, { ...page, title: "Seeds" }], up: 0 }],
    });
    if (!sides) {
      throw new Error("the group has tabs");
    }
    renderWithProviders(
      <RowSourcesContext value={{ chats: [], drafts: [] }}>
        <GroupRowLines
          chatTitles={new Map()}
          isOnScreen={false}
          sides={sides}
        />
      </RowSourcesContext>,
    );
    expect(screen.getByText("Garden plans")).toBeTruthy();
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

describe("the row of the group on screen", () => {
  it.each([
    ["a reply landing under the user", false, 0],
    ["a mark the user set", true, 1],
  ])("shows %s with unreadByUser %s as %d dots", (_, unreadByUser, dots) => {
    const id = ChatIdSchema.parse("2026-09-16-plan-the-garden");
    const tab: WindowTab = {
      group: "group:a",
      href: chatHref(id),
      id: "screen-1",
      kind: "screen",
    };
    const chat: Chat = {
      archived: false,
      firstAsk: "Plan the garden",
      holds: { apps: [], files: [], sites: [] },
      id,
      lastUserMessageAt: 0,
      messageCount: 0,
      sessionId: StoreId.newSessionId(),
      starred: false,
      status: "idle",
      title: "Plan the garden",
      titleByApp: true,
      unread: true,
      unreadByUser,
      working: false,
    };
    renderWithProviders(
      <RowSourcesContext value={{ chats: [chat], drafts: [] }}>
        <GroupRowLines
          chatTitles={new Map()}
          isOnScreen
          sides={[{ tabs: [tab], up: tab }]}
        />
      </RowSourcesContext>,
    );
    expect(document.querySelectorAll('[data-chat-mark="unread"]').length).toBe(
      dots,
    );
  });
});

describe("the time under a chat's icon", () => {
  const leadId = ChatIdSchema.parse("2026-09-16-plan-the-garden");
  const otherId = ChatIdSchema.parse("2026-09-17-order-the-seeds");
  const tabOf = (id: typeof leadId): WindowTab => ({
    group: "group:a",
    href: chatHref(id),
    id: `screen-${id}`,
    kind: "screen",
  });
  const MINUTE = 60_000;
  const ago = (minutes: number) => Date.now() - minutes * MINUTE;
  const chat = (id: typeof leadId, state: Partial<Chat>): Chat => ({
    archived: false,
    firstAsk: "Plan the garden",
    holds: { apps: [], files: [], sites: [] },
    id,
    lastUserMessageAt: 0,
    latest: { at: 0, kind: "reply", text: "The beds are planned." },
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
  const timeIn = (
    lead: Partial<Chat>,
    {
      isOnScreen = false,
      other,
    }: { isOnScreen?: boolean; other?: Partial<Chat> } = {},
  ) => {
    const tabs: [WindowTab, ...WindowTab[]] = [
      tabOf(leadId),
      ...(other ? [tabOf(otherId)] : []),
    ];
    renderWithProviders(
      <RowSourcesContext
        value={{
          chats: [chat(leadId, lead), ...(other ? [chat(otherId, other)] : [])],
          drafts: [],
        }}
      >
        <GroupRowLines
          chatTitles={new Map()}
          isOnScreen={isOnScreen}
          isTimeShown
          sides={[{ tabs, up: tabs[0] }]}
        />
      </RowSourcesContext>,
    );
    const time = document.querySelector("[data-chat-time]");
    return time && [time.textContent, time.getAttribute("aria-label")];
  };

  it.each<[Partial<Chat>, string, string]>([
    [{ status: "working", working: true }, "14m", "Working for 14 minutes"],
    [{ status: "waiting" }, "14m", "Waiting on you for 14 minutes"],
    [{ status: "failed" }, "14m", "Stopped 14 minutes ago"],
    [{ unread: true }, "14m", "Done 14 minutes ago"],
  ])("of %o", (state, short, words) => {
    expect(timeIn({ ...state, statusSince: ago(14.5) })).toEqual([
      short,
      words,
    ]);
  });

  it.each([
    [59.5, "59m"],
    [23.5 * 60, "23h"],
    [99.5 * 24 * 60, "99d"],
    [101 * 24 * 60, "14w"],
    [800 * 24 * 60, "2y"],
  ])("after %d minutes is %s", (minutes, short) => {
    expect(timeIn({ status: "waiting", statusSince: ago(minutes) })?.[0]).toBe(
      short,
    );
  });

  it("is left out in a state's first minute", () => {
    expect(timeIn({ status: "waiting", statusSince: ago(0.5) })).toBeNull();
  });

  it("is left out of a reply already read, or on screen", () => {
    expect(timeIn({ statusSince: ago(14) })).toBeNull();
    expect(
      timeIn({ statusSince: ago(14), unread: true }, { isOnScreen: true }),
    ).toBeNull();
  });

  it("is left out under a spinner another chat of the group turns", () => {
    expect(
      timeIn(
        { status: "failed", statusSince: ago(14) },
        { other: { status: "working", statusSince: ago(3), working: true } },
      ),
    ).toBeNull();
  });
});
