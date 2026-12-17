import { type WindowTab } from "@/shared/window/window-tab";
import { fileHref } from "@/shared/computer-href";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  type BesideAsk,
  handOverBesideChat,
  openBesideChat,
} from "@/shared/window/beside-chat";
import { groupLayoutOf, type WindowTabs } from "@/shared/window/tab-model";
import { chatHref, newChatHref } from "@/shared/window/window-href";

/**
 * Where everything opened beside a chat lands today, the person's opens and
 * the agent's, over every shape of group that places them differently: one
 * line per case, kept in a file so a change to placement shows as the lines
 * it moves. Kept as a record on purpose: a refactor of placement keeps every
 * line, and a change meant to move one says which.
 *
 * Each line reads `shape · ask → group after`, the group drawn as its sides
 * in brackets, `*` on the tab up on its side, `+` on the tab the open made,
 * and `⌨` on the side with the keyboard.
 */

const CHAT = ChatIdSchema.parse("2026-11-14-renewals");
const G = "group:one";

const chat: WindowTab = {
  group: G,
  href: chatHref(CHAT),
  id: "chat",
  kind: "screen",
};
const page = (
  id: string,
  {
    mine = false,
    shown = false,
    side,
  }: { mine?: boolean; shown?: boolean; side?: 1 } = {},
): WindowTab => ({
  group: G,
  id,
  kind: "page",
  openedAt: 0,
  url: `https://${id}.example/`,
  ...(side === undefined ? {} : { side }),
  ...(mine ? { openedBy: CHAT } : {}),
  ...(shown ? { shownToPerson: true } : {}),
});
const blank: WindowTab = {
  group: G,
  href: newChatHref(),
  id: "blank",
  kind: "screen",
  side: 1,
};

function groupOf(
  tabs: WindowTab[],
  keyboard: string,
  beside?: string,
): WindowTabs {
  return {
    activeByGroup: { [G]: keyboard },
    ...(beside === undefined ? {} : { besideByGroup: { [G]: beside } }),
    tabs,
  };
}

/** Every shape of group the placement rules tell apart. */
const SHAPES: [string, WindowTabs][] = [
  ["chat alone", groupOf([chat], "chat")],
  ["chat alone, your page behind it", groupOf([chat, page("yours")], "chat")],
  [
    "chat alone, agent's page behind it",
    groupOf([chat, page("work", { mine: true })], "chat"),
  ],
  ["chat alone, your page up over it", groupOf([chat, page("yours")], "yours")],
  [
    "chat alone, agent's page up over it",
    groupOf([chat, page("work", { mine: true })], "work"),
  ],
  ["chat | blank New Tab", groupOf([chat, blank], "chat", "blank")],
  [
    "chat | your page, ⌨ chat",
    groupOf([chat, page("yours", { side: 1 })], "chat", "yours"),
  ],
  [
    "chat | your page, ⌨ page",
    groupOf([chat, page("yours", { side: 1 })], "yours", "chat"),
  ],
  [
    "chat | agent's work page, ⌨ chat",
    groupOf([chat, page("work", { mine: true, side: 1 })], "chat", "work"),
  ],
  [
    "chat | agent's work page, ⌨ page",
    groupOf([chat, page("work", { mine: true, side: 1 })], "work", "chat"),
  ],
  [
    "chat | page agent showed, ⌨ chat",
    groupOf(
      [chat, page("shown", { mine: true, shown: true, side: 1 })],
      "chat",
      "shown",
    ),
  ],
  [
    "chat | two of your pages, ⌨ chat",
    groupOf(
      [chat, page("one", { side: 1 }), page("two", { side: 1 })],
      "chat",
      "one",
    ),
  ],
  [
    "your page | chat on the right, ⌨ chat",
    groupOf([page("yours"), { ...chat, side: 1 }], "chat", "yours"),
  ],
];

/** The person's opens, by gesture, and the agent's, by what it asks. */
const ASKS: [
  string,
  Omit<BesideAsk, "chatTab">,
  { mine?: boolean; url?: string },
][] = [
  ["click", { gesture: "click" }, {}],
  [
    "click a page already open there",
    { gesture: "click" },
    { url: "https://yours.example/" },
  ],
  ["open in new tab", { gesture: "newTab" }, {}],
  ["⌘-click", { gesture: "background" }, {}],
  ["agent opens to work", { agent: "work" }, { mine: true }],
  ["agent shows", { agent: "show" }, { mine: true }],
  ["agent shows --behind", { agent: "behind" }, { mine: true }],
  ["agent shows --front", { agent: "front" }, { mine: true }],
  [
    "agent shows, group off screen",
    { agent: "show", isOnScreen: false },
    { mine: true },
  ],
];

function drawn(state: WindowTabs, made: string | undefined): string {
  const layout = groupLayoutOf(state, G);
  return layout.sides
    .map((side, index) => {
      const tabs = side.tabs
        .map(
          (tab) =>
            `${tab.id}${tab.id === side.up ? "*" : ""}${tab.id === made ? "+" : ""}`,
        )
        .join(" ");
      return `[${index === layout.focused ? "⌨ " : ""}${tabs}]`;
    })
    .join(" ");
}

function lines(): string[] {
  return SHAPES.flatMap(([shape, state]) => [
    ...ASKS.map(
      ([name, ask, { mine = false, url = "https://new.example/" }]) => {
        const opening: WindowTab = {
          group: G,
          id: "new",
          kind: "page",
          openedAt: 1,
          url,
          ...(mine ? { openedBy: CHAT } : {}),
        };
        const placed = openBesideChat(state, opening, {
          ...ask,
          chatTab: "chat",
        });
        const made = placed.state.tabs.some((tab) => tab.id === "new")
          ? "new"
          : undefined;
        return `${shape} · ${name} → ${placed.id === undefined ? "nothing opens" : drawn(placed.state, made)}`;
      },
    ),
    (() => {
      const placed = handOverBesideChat(state, {
        chatTab: "chat",
        href: fileHref("/Users/mac-user/report.pdf"),
        id: "new",
        openedBy: CHAT,
      });
      return `${shape} · reply hands over a file → ${placed.id === undefined ? "nothing opens" : drawn(placed.state, placed.isNew ? "new" : undefined)}`;
    })(),
  ]);
}

describe("where what is opened beside a chat lands", () => {
  it("keeps every case where it lands today", async () => {
    await expect(`${lines().join("\n")}\n`).toMatchFileSnapshot(
      "./placement-record/beside-chat.txt",
    );
  });
});
