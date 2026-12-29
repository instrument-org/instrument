import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  groupTitleOf,
  isUnreadInGroups,
  leadTabOf,
  type RowSides,
  useGroupLeadUpkeep,
} from "./group-leads";
import { type GroupOwn, groupLayoutOf } from "@/shared/window/tab-model";
import { chatHref, newChatHref } from "@/shared/window/window-href";
import { ChatIdSchema } from "@instrument-org/workspace/client";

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

describe("whether the sidebar has a chat with a reply unseen", () => {
  const unseen = ChatIdSchema.parse("2026-09-16-plan-the-garden");
  const chatTab = (id: string, group: string): WindowTab => ({
    group,
    href: chatHref(unseen),
    id,
    kind: "screen",
  });
  const layouts = (tabs: WindowTab[], up: Record<string, string>) =>
    ["a", "b"].map((group) => ({
      group,
      layout: groupLayoutOf({ activeByGroup: up, tabs }, group),
    }));

  it.each<
    [string, WindowTab[], Record<string, string>, string | undefined, boolean]
  >([
    [
      "in a group off screen",
      [chatTab("a1", "a"), tab("b1", "b")],
      {},
      "b",
      true,
    ],
    [
      "behind the tab up on screen",
      [tab("a1", "a"), chatTab("a2", "a")],
      { a: "a1" },
      "a",
      true,
    ],
    [
      "up in the group on screen",
      [chatTab("a1", "a"), tab("a2", "a")],
      { a: "a1" },
      "a",
      false,
    ],
    ["in no group", [tab("a1", "a"), tab("b1", "b")], {}, undefined, false],
  ])("is %s: %s", (_, tabs, up, groupUp, expected) => {
    expect(
      isUnreadInGroups({
        groupUp,
        groups: layouts(tabs, up),
        chats: [{ id: unseen, unread: true, unreadByUser: false }],
      }),
    ).toBe(expected);
  });

  it("is so for the tab up when the user marked its chat unread", () => {
    expect(
      isUnreadInGroups({
        chats: [{ id: unseen, unread: true, unreadByUser: true }],
        groupUp: "a",
        groups: layouts([chatTab("a1", "a")], { a: "a1" }),
      }),
    ).toBe(true);
  });
});
