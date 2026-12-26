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
        <GroupRowLines chatTitles={new Map()} sides={sides} />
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
  ] as const)("of a %s chat has the stopped badge: %s", (status, stopped) => {
    renderWithProviders(
      <RowSourcesContext value={{ chats: [chat(status)], drafts: [] }}>
        <GroupRowLines
          chatTitles={new Map()}
          sides={[{ tabs: [tab], up: tab }]}
        />
      </RowSourcesContext>,
    );
    expect(document.querySelector('[data-chat-badge="stopped"]') !== null).toBe(
      stopped,
    );
  });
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

  const lead = "lead";
  const other = "other";

  it.each<
    [
      string,
      Partial<Chat>,
      Partial<Chat>,
      { badges: string[]; dots: string[]; spinners: string[] },
    ]
  >([
    [
      "the other at work",
      {},
      atWork,
      { badges: [], dots: [], spinners: [other] },
    ],
    [
      "the other unread",
      {},
      { unread: true },
      { badges: [], dots: [other], spinners: [] },
    ],
    [
      "the other at work and unread",
      {},
      { ...atWork, unread: true },
      { badges: [], dots: [other], spinners: [other] },
    ],
    [
      "the other asking",
      {},
      { status: "waiting", working: true },
      { badges: [other], dots: [], spinners: [] },
    ],
    [
      "the lead at work",
      atWork,
      {},
      { badges: [], dots: [], spinners: [lead] },
    ],
    [
      "both at work",
      atWork,
      atWork,
      { badges: [], dots: [], spinners: [lead, other] },
    ],
    [
      "the lead asking and unread, the other at work",
      { status: "waiting", unread: true },
      atWork,
      { badges: [lead], dots: [lead], spinners: [other] },
    ],
    [
      "the lead stopped, the other at work",
      { status: "failed" },
      atWork,
      { badges: [lead], dots: [], spinners: [other] },
    ],
  ])(
    "with %s: each chat's mark says its own state",
    (_, leadState, otherState, expected) => {
      const tabs = [tabOf(leadId, 1), tabOf(otherId, 2)] as const;
      renderWithProviders(
        <RowSourcesContext
          value={{
            chats: [chat(leadId, leadState), chat(otherId, otherState)],
            drafts: [],
          }}
        >
          <GroupRowLines
            chatTitles={new Map()}
            sides={[{ tabs, up: tabs[0] }]}
          />
        </RowSourcesContext>,
      );
      // Which line's mark has it: the lead's is on the first, the other's on the second.
      const lines = [...document.querySelectorAll("[data-row-half] > div")];
      const marksWith = (selector: string) =>
        [lead, other].filter((_name, index) =>
          lines[index]?.querySelector(selector),
        );
      expect({
        badges: marksWith("[data-chat-badge]"),
        dots: marksWith('[data-chat-mark="unread"]'),
        spinners: marksWith("[data-chat-working]"),
      }).toEqual(expected);
    },
  );

  it("keeps a working chat past the fifth mark, in tab order", () => {
    const pages = [2, 3, 4, 5, 6, 7].map(
      (n): WindowTab => ({
        group: "group:a",
        id: `page-${n}`,
        kind: "page",
        openedAt: 0,
        openedUrl: `https://site-${n}.test/`,
      }),
    );
    const tabs = [tabOf(leadId, 1), ...pages, tabOf(otherId, 8)] as const;
    renderWithProviders(
      <RowSourcesContext
        value={{
          chats: [chat(leadId, {}), chat(otherId, atWork)],
          drafts: [],
        }}
      >
        <GroupRowLines chatTitles={new Map()} sides={[{ tabs, up: tabs[0] }]} />
      </RowSourcesContext>,
    );
    const marks = document
      .querySelector("[data-chat-working]")
      ?.closest("[data-row-half] > div > span");
    expect(marks?.children).toHaveLength(5);
    expect(
      marks?.lastElementChild?.querySelector("[data-chat-working]"),
    ).not.toBeNull();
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
  const timeIn = (lead: Partial<Chat>, other?: Partial<Chat>) => {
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

  it("is left out of a reply already read", () => {
    expect(timeIn({ statusSince: ago(14) })).toBeNull();
  });

  it("is the lead's own while another chat of the group works", () => {
    expect(
      timeIn(
        { statusSince: ago(14), unread: true },
        { status: "working", statusSince: ago(3), working: true },
      )?.[1],
    ).toBe("Done 14 minutes ago");
  });
});
