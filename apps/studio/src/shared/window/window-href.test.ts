import { fileHref } from "@/shared/computer-href";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  chatOfHref,
  chatOfHrefPrefix,
  chatOfSessionPrefix,
  chatSessionOfHref,
  matchScreen,
  sameHref,
} from "./window-href";

describe("chatOfHrefPrefix", () => {
  const chats = [
    ChatIdSchema.parse("2026-10-01-roofer"),
    ChatIdSchema.parse("2026-10-01-roofer-2"),
    ChatIdSchema.parse("2026-10-02-trip"),
  ];

  it.each([
    ["the start of one id", "/chats/2026-10-02", chats[2]],
    ["a whole id another id starts with", "/chats/2026-10-01-roofer", chats[0]],
    ["an id in the wrong case", "/chats/2026-10-02-TRIP", chats[2]],
    ["a start two ids share", "/chats/2026-10-01", undefined],
    ["a start no id has", "/chats/2026-11", undefined],
    ["the chats as a whole", "/chats", undefined],
    ["another screen", "/tasks/2026-10-02-trip", undefined],
  ])("resolves %s", (_case, href, expected) => {
    expect(chatOfHrefPrefix(href, chats)).toBe(expected);
  });
});

describe("a chat's address", () => {
  it.each([
    ["a chat id", "/chats/2026-10-02-trip", "2026-10-02-trip", undefined],
    [
      "a session, as older links have it",
      "/chats/ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
      undefined,
      "ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
    ],
    ["the chats as a whole", "/chats", undefined, undefined],
    ["another screen", "/tasks/2026-10-02-trip", undefined, undefined],
  ])("reads %s", (_case, href, chat, session) => {
    expect([chatOfHref(href), chatSessionOfHref(href)]).toEqual([
      chat,
      session,
    ]);
  });
});

describe("chatOfSessionPrefix", () => {
  const chats = [
    {
      id: ChatIdSchema.parse("2026-10-01-roofer"),
      sessionId: "ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
    },
    {
      id: ChatIdSchema.parse("2026-10-02-trip"),
      sessionId: "ses_01JABBBBBBBBBBBBBBBBBBBBBB",
    },
  ];

  it.each([
    ["the start of one chat's session", "/chats/ses_01JAB", chats[1]?.id],
    ["one in the wrong case", "/chats/SES_01jaa", chats[0]?.id],
    ["a start two sessions share", "/chats/ses_01JA", undefined],
    ["a chat's own id", "/chats/2026-10-01-roofer", undefined],
  ])("resolves %s", (_case, href, expected) => {
    expect(chatOfSessionPrefix(href, chats)).toBe(expected);
  });
});

describe("sameHref", () => {
  const FILE = "/Users/casey/notes/alpha.md";

  it.each([
    // The router writes a pushed address back out with `~` as `%7E`, and the
    // two have to read as one screen or the tab never follows the push.
    [
      "a file's address and the router's spelling of it",
      fileHref(FILE),
      `/files?file=${encodeURIComponent(FILE)}&path=&root=%7E`,
      true,
    ],
    [
      "the same search in another order",
      "/files?root=~&path=",
      "/files?path=&root=~",
      true,
    ],
    [
      "two files",
      fileHref(FILE),
      fileHref("/Users/casey/notes/beta.md"),
      false,
    ],
  ])("compares %s", (_case, a, b, expected) => {
    expect(sameHref(a, b)).toBe(expected);
  });
});

it("reads every kind of address", () => {
  const hrefs = [
    "/browser",
    "/files?path=&root=~",
    "/files?file=%2FUsers%2Fme%2Fa.md&path=&root=~&tree=%2FUsers%2Fme",
    "/files?file=%2FUsers%2Fme%2Fa.md&path=&root=~&version=%2FUsers%2Fme%2F.versions%2Fa.md",
    "/apps",
    "/apps/",
    "/apps?show=shopping",
    "/apps?show=ready",
    "/apps?show=no-such-part",
    "/apps/gmail",
    "/apps/gmail/extra",
    "/chats",
    "/chats/",
    "/chats/2026-10-02-trip",
    "/chats/2026-10-02-trip/",
    "/chats/ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
    "/chats/2026-10",
    "/tasks",
    "/tasks?chat=2026-10-02-trip",
    "/tasks?chat=nope",
    "/tasks/ses_01JAAAAAAAAAAAAAAAAAAAAAAA?chat=2026-10-02-trip",
    "/tasks/not-a-session",
    "/release-notes",
    "/help",
    "/help/whats-new",
    "/help/about",
    "/extensions",
    "/debug",
    "/debug/components/colors",
    "/chat-list",
    "/chat-list?q=trip",
    "/chat-list?place=scheduled",
    "/memory",
    "/memory/trip-notes",
    "/memory/a/b",
    "/skills",
    "/skills/provider%3Aweb",
    "/projects/prj_01JDAILY",
    "/settings",
    "/settings/providers",
    "/settings/General",
    "/settings/theme",
    "/screen/shortcuts",
    "/nowhere",
  ];
  expect(Object.fromEntries(hrefs.map((href) => [href, matchScreen(href)])))
    .toMatchInlineSnapshot(`
      {
        "/apps": {
          "kind": "apps",
        },
        "/apps/": {
          "kind": "apps",
        },
        "/apps/gmail": {
          "kind": "app",
          "slug": "gmail",
        },
        "/apps/gmail/extra": {
          "kind": "unknown",
        },
        "/apps?show=no-such-part": {
          "kind": "apps",
        },
        "/apps?show=ready": {
          "kind": "apps",
          "part": "ready",
        },
        "/apps?show=shopping": {
          "kind": "apps",
          "part": "shopping",
        },
        "/browser": {
          "kind": "browser",
        },
        "/chat-list": {
          "kind": "chats",
        },
        "/chat-list?place=scheduled": {
          "kind": "scheduled",
        },
        "/chat-list?q=trip": {
          "kind": "chats",
        },
        "/chats": {
          "kind": "inbox",
        },
        "/chats/": {
          "kind": "inbox",
        },
        "/chats/2026-10": {
          "chat": "2026-10",
          "kind": "chat",
        },
        "/chats/2026-10-02-trip": {
          "chat": "2026-10-02-trip",
          "kind": "chat",
        },
        "/chats/2026-10-02-trip/": {
          "chat": "2026-10-02-trip",
          "kind": "chat",
        },
        "/chats/ses_01JAAAAAAAAAAAAAAAAAAAAAAA": {
          "kind": "chatOfSession",
          "session": "ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
        },
        "/debug": {
          "kind": "debug",
          "pathname": "/debug",
        },
        "/debug/components/colors": {
          "kind": "debug",
          "pathname": "/debug/components/colors",
        },
        "/extensions": {
          "kind": "extensions",
        },
        "/files?file=%2FUsers%2Fme%2Fa.md&path=&root=~&tree=%2FUsers%2Fme": {
          "file": "/Users/me/a.md",
          "kind": "computer",
          "path": "",
          "root": "~",
          "tree": "/Users/me",
        },
        "/files?file=%2FUsers%2Fme%2Fa.md&path=&root=~&version=%2FUsers%2Fme%2F.versions%2Fa.md": {
          "file": "/Users/me/a.md",
          "kind": "computer",
          "path": "",
          "root": "~",
          "version": "/Users/me/.versions/a.md",
        },
        "/files?path=&root=~": {
          "kind": "computer",
          "path": "",
          "root": "~",
        },
        "/help": {
          "kind": "help",
        },
        "/help/about": {
          "kind": "help",
          "page": "about",
        },
        "/help/whats-new": {
          "kind": "help",
          "page": "release-notes",
        },
        "/memory": {
          "kind": "unknown",
        },
        "/memory/a/b": {
          "kind": "unknown",
        },
        "/memory/trip-notes": {
          "kind": "memory",
          "name": "trip-notes",
        },
        "/nowhere": {
          "kind": "unknown",
        },
        "/projects/prj_01JDAILY": {
          "kind": "project",
          "name": "prj_01JDAILY",
        },
        "/release-notes": {
          "kind": "help",
          "page": "release-notes",
        },
        "/screen/shortcuts": {
          "kind": "namedScreen",
          "name": "shortcuts",
        },
        "/settings": {
          "kind": "settings",
        },
        "/settings/General": {
          "kind": "setting",
          "name": "General",
        },
        "/settings/providers": {
          "kind": "settings",
          "section": "providers",
        },
        "/settings/theme": {
          "kind": "setting",
          "name": "theme",
        },
        "/skills": {
          "kind": "unknown",
        },
        "/skills/provider%3Aweb": {
          "kind": "skill",
          "name": "provider:web",
        },
        "/tasks": {
          "kind": "unknown",
        },
        "/tasks/not-a-session": {
          "kind": "unknown",
        },
        "/tasks/ses_01JAAAAAAAAAAAAAAAAAAAAAAA?chat=2026-10-02-trip": {
          "chat": "2026-10-02-trip",
          "kind": "task",
          "task": "ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
        },
        "/tasks?chat=2026-10-02-trip": {
          "kind": "unknown",
        },
        "/tasks?chat=nope": {
          "kind": "unknown",
        },
      }
    `);
});

describe("an address read twice", () => {
  it("is the same screen object, which every tab's row and command reads", () => {
    const href = "/files?path=Trip&root=~";
    expect(matchScreen(href)).toBe(matchScreen(href));
  });
});
