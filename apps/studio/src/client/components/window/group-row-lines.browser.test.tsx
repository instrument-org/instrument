import { type WindowTab } from "@/shared/window/window-tab";
import { renderInBrowser } from "@/tests/render-browser";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import { type Chat } from "./chats";
import { GroupRowLines } from "./group-row-lines";
import { RowSourcesContext } from "./row-half";
import { chatHref } from "@/shared/window/window-href";

const CHAT_ID = ChatIdSchema.parse("2026-09-16-plan-the-garden");
const TITLE = "Plan the garden layout";

const WORKING: Chat = {
  archived: false,
  firstAsk: "Plan the garden",
  holds: { apps: [], files: [], sites: [] },
  id: CHAT_ID,
  lastUserMessageAt: 0,
  messageCount: 0,
  sessionId: StoreId.newSessionId(),
  starred: false,
  status: "working",
  title: TITLE,
  titleByApp: true,
  unread: false,
  unreadByUser: false,
  working: true,
};

const TAB: WindowTab = {
  group: "group:a",
  href: chatHref(CHAT_ID),
  id: "screen-1",
  kind: "screen",
};

it("shimmers the title of a chat at work on a row that is one line in a short window", async () => {
  await renderInBrowser(
    <RowSourcesContext value={{ chats: [WORKING], drafts: [] }}>
      <div className="w-60" data-group-list>
        <GroupRowLines
          chatTitles={new Map([[CHAT_ID, TITLE]])}
          isOnScreen={false}
          sides={[{ tabs: [TAB], up: TAB }]}
        />
      </div>
    </RowSourcesContext>,
  );
  const shown = () =>
    [...document.querySelectorAll(".title-fade")]
      .filter((title) => title.getClientRects().length > 0)
      .map((title) => [
        title.textContent,
        title.classList.contains("shiny-text"),
      ]);
  expect(shown()).toEqual([
    [TITLE, false],
    ["Working", true],
  ]);
  document.documentElement.toggleAttribute("data-short-window", true);
  try {
    expect(shown()).toEqual([[TITLE, true]]);
  } finally {
    document.documentElement.removeAttribute("data-short-window");
  }
});

it("sizes a row in the sidebar's column by its lines: two, and one in a short window", async () => {
  await renderInBrowser(
    <RowSourcesContext value={{ chats: [WORKING], drafts: [] }}>
      {/* A column, as the sidebar's row is: there a least height sizes the half. */}
      <div className="flex w-60 flex-col" data-group-list>
        <GroupRowLines
          chatTitles={new Map([[CHAT_ID, TITLE]])}
          isOnScreen={false}
          sides={[{ tabs: [TAB], up: TAB }]}
        />
      </div>
    </RowSourcesContext>,
  );
  const half = document.querySelector<HTMLElement>("[data-row-half]");
  expect(half?.offsetHeight).toBe(40);
  document.documentElement.toggleAttribute("data-short-window", true);
  try {
    expect(half?.offsetHeight).toBe(24);
  } finally {
    document.documentElement.removeAttribute("data-short-window");
  }
});

const FAILED_PAGE: WindowTab = {
  group: "group:b",
  id: "page-1",
  kind: "page",
  openedAt: 0,
  title: "Harbor timetable",
  url: "https://harbor.example/",
};

it.each<[string, WindowTab, string[]]>([
  ["a chat that stopped, which its bubble says", TAB, [TITLE]],
  [
    "a page that failed, with its word",
    FAILED_PAGE,
    ["Harbor timetable", "Can’t connect"],
  ],
])(
  "shows %s on a row that is one line in a short window",
  async (_row, tab, shown) => {
    await renderInBrowser(
      <RowSourcesContext
        value={{
          chats: [{ ...WORKING, status: "failed", working: false }],
          drafts: [],
          pageLoads: new Map([[FAILED_PAGE.id, "failed"]]),
        }}
      >
        <div className="w-60" data-group-list>
          <GroupRowLines
            chatTitles={new Map([[CHAT_ID, TITLE]])}
            isOnScreen={false}
            sides={[{ tabs: [tab], up: tab }]}
          />
        </div>
      </RowSourcesContext>,
    );
    document.documentElement.toggleAttribute("data-short-window", true);
    try {
      expect(
        [...document.querySelectorAll(".title-fade")]
          .filter((line) => line.getClientRects().length > 0)
          .map((line) => line.textContent),
      ).toEqual(shown);
    } finally {
      document.documentElement.removeAttribute("data-short-window");
    }
  },
);
