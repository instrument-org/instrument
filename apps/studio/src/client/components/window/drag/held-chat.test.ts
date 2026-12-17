import { type WindowTab } from "@/shared/window/window-tab";
import { type Draft } from "@/shared/drafts";
import { chatAddressOf } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { withChatAttached } from "@/shared/window/draft-links";
import { chatHref } from "@/shared/window/window-href";
import { chatOfHeld } from "./held-chat";
import { outcomeOf } from "./letting-go";
import { type Held } from "./types";

const PORTO = "2026-11-02-porto" as ChatId;

const TABS: WindowTab[] = [
  { href: chatHref(PORTO), id: "tab_chat", kind: "screen" },
  { href: "/apps", id: "tab_apps", kind: "screen" },
];

describe("chatOfHeld", () => {
  it.each<[string, Held, ChatId | undefined]>([
    [
      "a chat's tab",
      { group: "g1", id: "tab_chat", key: "k", kind: "tab", side: 0 },
      PORTO,
    ],
    [
      "another screen's tab",
      { group: "g1", id: "tab_apps", key: "k", kind: "tab", side: 0 },
      undefined,
    ],
    [
      "a side panel chat row",
      {
        id: "tab_row",
        kind: "link",
        shortcut: true,
        title: "Porto trip",
        url: chatAddressOf(PORTO),
      },
      PORTO,
    ],
    [
      "a chat chip from a reply, by the system's drag",
      { id: "tab_x", kind: "link", title: "", url: chatAddressOf(PORTO) },
      PORTO,
    ],
    [
      "another window's link, whose address comes only at the release",
      { id: "tab_x", kind: "link", title: "", url: "" },
      undefined,
    ],
    [
      "a web page's link",
      { id: "tab_x", kind: "link", title: "", url: "https://example.com/" },
      undefined,
    ],
  ])("%s", (_name, held, chat) => {
    expect(chatOfHeld(held, TABS)).toBe(chat);
  });
});

describe("a chat let go on a message box", () => {
  it("attaches, saying so in the box's own outline", () => {
    const tab: Held = {
      group: "g1",
      id: "tab_chat",
      key: "k",
      kind: "tab",
      side: 0,
    };
    expect(outcomeOf(tab, { box: "c1", chat: PORTO, kind: "attach" })).toEqual({
      does: "attach",
      line: undefined,
    });
    expect(outcomeOf(tab, { box: "c1", kind: "attach" })).toEqual({
      does: "nothing",
      line: undefined,
    });
  });

  it("goes on the draft once, after what is on it", () => {
    const draft: Draft = {
      context: [{ kind: "link", url: "https://example.com/" }],
      createdAt: 0,
      id: "d1",
      updatedAt: 0,
      words: "",
    };
    const once = withChatAttached(draft, PORTO);
    expect(once.context).toEqual([
      { kind: "link", url: "https://example.com/" },
      { chat: PORTO, kind: "chat" },
    ]);
    expect(withChatAttached(once, PORTO)).toBe(once);
  });
});
