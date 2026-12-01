import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  askedFromChat,
  askedOfBookmark,
  asksOwnPlace,
  type OpenAsk,
  ownPlaceOf,
} from "./open-ask";

const CHAT = ChatIdSchema.parse("2026-10-01-roofer");

describe("ownPlaceOf", () => {
  it.each<[OpenAsk | undefined, OpenAsk | undefined]>([
    [undefined, undefined],
    [{}, undefined],
    [{ from: { chat: CHAT, kind: "chat" } }, undefined],
    [{ gesture: "browserPage" }, undefined],
    [{ gesture: "newTab" }, { gesture: "newTab" }],
    [
      { from: { chat: CHAT, kind: "chat" }, gesture: "background" },
      { gesture: "background" },
    ],
    [{ gesture: "newWindow" }, { gesture: "newWindow" }],
    [
      { from: { chat: CHAT, kind: "chat", tab: "tab_chat" }, gesture: "split" },
      { from: { kind: "tab", tab: "tab_chat" }, gesture: "split" },
    ],
    [{ gesture: "window" }, { gesture: "window" }],
  ])("passes on %o as %o", (ask, expected) => {
    expect(ownPlaceOf(ask)).toEqual(expected);
    expect(asksOwnPlace(ask)).toBe(expected !== undefined);
  });
});

describe("an open asked from a chat", () => {
  const chat = { chat: CHAT, tab: "tab_chat" };
  const inChat = { chat: CHAT, kind: "chat", tab: "tab_chat" } as const;
  it.each<[string, OpenAsk | undefined, OpenAsk, OpenAsk]>([
    ["a plain click", undefined, { from: inChat }, { from: inChat }],
    [
      "a browser's own page",
      { gesture: "browserPage" },
      { from: inChat },
      { from: inChat },
    ],
    [
      "a Cmd-click",
      { gesture: "background" },
      { from: inChat, gesture: "background" },
      { gesture: "background" },
    ],
    [
      "a Shift-click",
      { gesture: "newWindow" },
      { from: inChat, gesture: "newTab" },
      { gesture: "newWindow" },
    ],
    [
      "Open in Split from the chat's tab",
      { from: { kind: "tab", tab: "tab_chat" }, gesture: "split" },
      { from: { kind: "tab", tab: "tab_chat" }, gesture: "split" },
      { from: { kind: "tab", tab: "tab_chat" }, gesture: "split" },
    ],
  ])(
    "places %s beside the chat or in the window",
    (_case, ask, beside, own) => {
      expect(askedFromChat(ask, chat, { newTabs: "beside" })).toEqual(beside);
      expect(askedFromChat(ask, chat, { newTabs: "own" })).toEqual(own);
    },
  );
});

describe("an open asked of a bookmark", () => {
  it.each<[OpenAsk, OpenAsk]>([
    [{}, {}],
    [{ gesture: "newTab" }, { from: { kind: "bookmark" }, gesture: "newTab" }],
    [
      { gesture: "background" },
      { from: { kind: "bookmark" }, gesture: "background" },
    ],
    [{ gesture: "split" }, { gesture: "split" }],
  ])("reads %o as %o", (ask, expected) => {
    expect(askedOfBookmark(ask)).toEqual(expected);
  });
});
