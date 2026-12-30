import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  groupTitleOf,
  leadTabOf,
  needInGroups,
  type RowSides,
  useGroupLeadUpkeep,
} from "./group-leads";
import { type GroupOwn, groupLayoutOf } from "@/shared/window/tab-model";
import { chatHref, newChatHref } from "@/shared/window/window-href";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { type Chat } from "./chats";

const tab = (id: string, group: string): WindowTab => ({
  group,
  href: `/files?path=${id}`,
  id,
  kind: "screen",
});

const TABS = [tab("a1", "a"), tab("a2", "a"), tab("b1", "b")];

/** The tab up in each group, and what each group keeps of its own. */
const kept = vi.hoisted(
  (): {
    own: Record<string, GroupOwn>;
    up: Record<string, string>;
  } => ({ own: {}, up: {} }),
);

vi.mock("@/client/components/window/window-tabs", () => ({
  useWindowTabs: () => ({
    groupOwn: kept.own,
    layoutOf: (group: string) =>
      groupLayoutOf({ activeByGroup: kept.up, tabs: TABS }, group),
    setGroupOwn: (group: string, change: GroupOwn) => {
      kept.own = {
        ...kept.own,
        [group]: { ...kept.own[group], ...change },
      };
    },
  }),
}));

function Upkeep({ groupUp, listed }: { groupUp: string; listed: string[] }) {
  useGroupLeadUpkeep(groupUp, listed);
  return null;
}

const CHAT = ChatIdSchema.parse("2026-11-14-roofer-quotes");
const CHAT_TAB: WindowTab = {
  group: "a",
  href: chatHref(CHAT),
  id: "chat",
  kind: "screen",
};
const PAGE: WindowTab = {
  group: "a",
  id: "page",
  kind: "page",
  openedAt: 1,
  title: "Roofers near me",
  url: "https://example.com/roofers",
};
const NEW_TAB: WindowTab = {
  group: "a",
  href: newChatHref("01M7BVSPAMVP4SR3P07E7PFGCQ"),
  id: "new",
  kind: "screen",
};

describe("the tab a group goes by", () => {
  beforeEach(() => {
    kept.own = {};
  });

  it("is held while the group is up, and taken again as it is left", () => {
    kept.up = { a: "a1", b: "b1" };
    const { rerender } = renderWithProviders(
      <Upkeep groupUp="a" listed={["a", "b"]} />,
    );
    const held = () =>
      Object.entries(kept.own).map(
        ([group, own]) => `${group}: ${own.lead ?? ""}`,
      );
    const said = [held()];

    // Another tab picked in the group that is up.
    kept.up = { a: "a2", b: "b1" };
    rerender(<Upkeep groupUp="a" listed={["a", "b"]} />);
    said.push(held());

    rerender(<Upkeep groupUp="b" listed={["a", "b"]} />);
    said.push(held());

    expect(said).toMatchInlineSnapshot(`
      [
        [
          "a: a1",
          "b: b1",
        ],
        [
          "a: a1",
          "b: b1",
        ],
        [
          "a: a2",
          "b: b1",
        ],
      ]
    `);
  });

  it("is the group's chat wherever it sits", () => {
    const [left] = TABS;
    expect(
      left &&
        leadTabOf(
          [
            { tabs: [left], up: left },
            { tabs: [CHAT_TAB], up: CHAT_TAB },
          ],
          left.id,
        ),
    ).toBe(CHAT_TAB);
  });

  const PROJECT_PAGE: WindowTab = {
    group: "a",
    href: newChatHref(undefined, { project: "kitchen" }),
    id: "project",
    kind: "screen",
  };
  const EMPTY_TAB: WindowTab = {
    group: "a",
    href: newChatHref(),
    id: "empty",
    kind: "screen",
  };

  /** A side of these tabs, the first in front. */
  const side = (up: WindowTab, ...rest: WindowTab[]) => ({
    tabs: [up, ...rest],
    up,
  });
  const FILE = tab("file", "a");

  it.each<[string, RowSides, string | undefined, string]>([
    ["a page, beside a new tab held", [side(NEW_TAB, PAGE)], "new", "page"],
    [
      "a page, beside a new tab in front",
      [side(NEW_TAB, PAGE)],
      undefined,
      "page",
    ],
    [
      "a page, beside a project's page held",
      [side(PROJECT_PAGE, PAGE)],
      "project",
      "page",
    ],
    [
      "a page, across from a new tab",
      [side(NEW_TAB), side(PAGE)],
      undefined,
      "page",
    ],
    [
      "the first tab that is not a new tab",
      [side(EMPTY_TAB, NEW_TAB, PAGE, FILE)],
      "new",
      "page",
    ],
    [
      "the new tab held, among new tabs",
      [side(EMPTY_TAB, NEW_TAB, PROJECT_PAGE)],
      "new",
      "new",
    ],
    [
      "the new tab in front, among new tabs",
      [side(EMPTY_TAB, NEW_TAB)],
      undefined,
      "empty",
    ],
    [
      "the tab in front, with no new tab and none held",
      [side(FILE, PAGE)],
      undefined,
      "file",
    ],
  ])("is %s", (_case, sides, held, lead) => {
    expect(leadTabOf(sides, held).id).toBe(lead);
  });
});

describe("a group's name", () => {
  it.each<[string, WindowTab[], string, string | undefined, string]>([
    [
      "its chat's, behind another tab",
      [PAGE, CHAT_TAB],
      "page",
      undefined,
      "Roofer quotes",
    ],
    ["the tab held for it", [PAGE, NEW_TAB], "new", "page", "Roofers near me"],
    [
      "its page's, with a new tab held and in front",
      [PAGE, NEW_TAB],
      "new",
      "new",
      "Roofers near me",
    ],
    [
      "the tab up, with none held",
      [PAGE, NEW_TAB],
      "page",
      undefined,
      "Roofers near me",
    ],
    [
      "a new tab's, whatever is typed in it",
      [NEW_TAB],
      "new",
      undefined,
      "New Tab",
    ],
  ])("is %s", (_case, tabs, up, held, name) => {
    expect(
      groupTitleOf(
        groupLayoutOf({ activeByGroup: { a: up }, tabs }, "a"),
        held,
        {
          appsBySlug: new Map(),
          chatTitles: new Map([[CHAT, "**Roofer** quotes"]]),
        },
      ),
    ).toBe(name);
  });
});

describe("what the sidebar's chats have for the person", () => {
  const first = ChatIdSchema.parse("2026-09-16-plan-the-garden");
  const second = ChatIdSchema.parse("2026-09-17-order-the-seeds");
  const chat = (id: typeof first, state: Partial<Chat>): Chat => ({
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
  const chatTab = (
    id: string,
    group: string,
    chatId: typeof first,
  ): WindowTab => ({ group, href: chatHref(chatId), id, kind: "screen" });
  // The first chat is up in a, on screen; the second is behind a page in b.
  const tabs = [
    chatTab("a1", "a", first),
    tab("b1", "b"),
    chatTab("b2", "b", second),
  ];
  const groups = ["a", "b"].map((group) => ({
    group,
    layout: groupLayoutOf({ activeByGroup: { a: "a1", b: "b1" }, tabs }, group),
  }));

  it.each<[string, Partial<Chat>, Partial<Chat>, string | undefined]>([
    ["nothing", {}, {}, undefined],
    ["a reply in a tab behind", {}, { unread: true }, "unread"],
    ["a reply in the tab on screen", { unread: true }, {}, undefined],
    [
      "a mark the user set in the tab on screen",
      { unread: true, unreadByUser: true },
      {},
      "unread",
    ],
    ["only work", {}, { status: "working", working: true }, undefined],
    ["a stop over a reply", { status: "limited" }, { unread: true }, "stopped"],
    [
      "a question over a stop",
      { status: "failed" },
      { status: "waiting" },
      "asking",
    ],
    [
      "a question in the tab on screen",
      { status: "waiting", unread: true },
      {},
      "asking",
    ],
  ])("is %s", (_, up, behind, expected) => {
    expect(
      needInGroups({
        chats: [chat(first, up), chat(second, behind)],
        groupUp: "a",
        groups,
      }),
    ).toBe(expected);
  });
});
