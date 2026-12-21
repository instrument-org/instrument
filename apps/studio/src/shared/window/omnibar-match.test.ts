import { describe, expect, it } from "vitest";

import {
  addressCompletion,
  bareAddress,
  byCompletionRank,
  directoryApp,
  isSearchWords,
  hostPathOf,
  matchEntries,
  matchNames,
  pastSearches,
  pathQuery,
  pickedPageCompletion,
} from "./omnibar-match";

const pages = [
  { title: "Pull requests", url: "https://github.com/acme/app/pulls" },
  { title: "Inbox", url: "https://mail.google.com/mail/u/0/" },
  { title: "GitHub", url: "https://www.github.com/" },
  { title: "Hacker News", url: "https://news.ycombinator.com/" },
];

describe("bareAddress", () => {
  it.each([
    ["https://www.github.com/", "github.com"],
    ["http://example.com/a/b/", "example.com/a/b"],
    ["https://mail.google.com/mail", "mail.google.com/mail"],
  ])("%s reads as %s", (url, bare) => {
    expect(bareAddress(url)).toBe(bare);
  });
});

describe("addressCompletion", () => {
  it.each([
    ["git", "hub.com"],
    ["GIT", "hub.com"],
    ["www.git", "hub.com"],
    ["github.com/ac", "me/app/pulls"],
    ["mail", ".google.com"],
    ["news", ".ycombinator.com"],
    ["nothing", ""],
    ["git hub", ""],
    ["", ""],
    ["https://gi", "thub.com"],
    ["HTTPS://www.gi", "thub.com"],
    ["https://", ""],
    ["http://gi", ""],
  ])("%j finishes with %j", (typed, rest) => {
    expect(addressCompletion(typed, pages)).toBe(rest);
  });

  // Chrome's inline completion: opened by address most, then visited most,
  // then newest; a bookmark never opened is a candidate, ranked last.
  const ranked = (
    candidates: {
      at?: number;
      typedCount: number;
      url: string;
      visitCount: number;
    }[],
  ) =>
    candidates.map((page) => ({ ...page, title: "" })).sort(byCompletionRank);

  it.each([
    [
      "a page typed often over a bookmark never opened",
      "gm",
      [
        { typedCount: 0, url: "https://gmx.net/", visitCount: 0 },
        { at: 1, typedCount: 5, url: "https://gmail.com/", visitCount: 5 },
      ],
      "ail.com",
    ],
    [
      "a page typed over a newer one visited more",
      "gm",
      [
        { at: 9, typedCount: 0, url: "https://gmx.net/", visitCount: 40 },
        { at: 1, typedCount: 1, url: "https://gmail.com/", visitCount: 2 },
      ],
      "ail.com",
    ],
    [
      "the page visited more when neither was typed",
      "gm",
      [
        { at: 9, typedCount: 0, url: "https://gmail.com/", visitCount: 4 },
        { at: 1, typedCount: 0, url: "https://gmx.net/", visitCount: 6 },
      ],
      "x.net",
    ],
    [
      "the newest when the counts tie",
      "gm",
      [
        { at: 1, typedCount: 2, url: "https://gmail.com/", visitCount: 3 },
        { at: 9, typedCount: 2, url: "https://gmx.net/", visitCount: 3 },
      ],
      "x.net",
    ],
    [
      "a bookmark when nothing visited fits",
      "gm",
      [
        { typedCount: 0, url: "https://gmx.net/", visitCount: 0 },
        { at: 9, typedCount: 3, url: "https://github.com/", visitCount: 9 },
      ],
      "x.net",
    ],
  ])("prefers %s", (_what, typed, candidates, rest) => {
    expect(addressCompletion(typed, ranked(candidates))).toBe(rest);
  });
});

describe("matchNames", () => {
  const names = ["Google Calendar", "Gmail", "Linear", "Calendly", "Slack"];

  it("ranks a start, then a word's start, then anywhere, then a near miss", () => {
    expect(matchNames("cal", names, (name) => name)).toEqual([
      "Calendly",
      "Google Calendar",
    ]);
    expect(matchNames("lin", names, (name) => name)).toEqual(["Linear"]);
    expect(matchNames("ack", names, (name) => name)).toEqual(["Slack"]);
    expect(matchNames("gmal", names, (name) => name)).toEqual(["Gmail"]);
  });
});

describe("pathQuery", () => {
  const where = { here: "/Users/me/Projects", home: "/Users/me" };

  it.each([
    ["~/Doc", { folder: "/Users/me", lead: "~/", prefix: "Doc" }],
    ["~/", { folder: "/Users/me", lead: "~/", prefix: "" }],
    ["~", { folder: "/Users/me", lead: "~/", prefix: "" }],
    ["/", { folder: "/", lead: "/", prefix: "" }],
    [
      "/Applications/Sa",
      { folder: "/Applications", lead: "/Applications/", prefix: "Sa" },
    ],
    ["app", { folder: "/Users/me/Projects", lead: "", prefix: "app" }],
    [
      "app/src/",
      { folder: "/Users/me/Projects/app/src", lead: "app/src/", prefix: "" },
    ],
    ["../Desk", { folder: "/Users/me", lead: "../", prefix: "Desk" }],
    [
      "My Folder/n",
      {
        folder: "/Users/me/Projects/My Folder",
        lead: "My Folder/",
        prefix: "n",
      },
    ],
  ])("%j", (typed, expected) => {
    expect(pathQuery(typed, where)).toEqual(expected);
  });

  it("reads a Windows path from its drive", () => {
    expect(
      pathQuery("C:\\Users\\me\\Doc", {
        here: "C:\\Users\\me",
        home: "C:\\Users\\me",
      }),
    ).toEqual({
      folder: "C:\\Users\\me",
      lead: "C:\\Users\\me\\",
      prefix: "Doc",
    });
  });
});

describe("hostPathOf", () => {
  const where = { here: "/Users/me/Projects", home: "/Users/me" };

  it.each([
    ["~", "/Users/me"],
    ["~/Desktop", "/Users/me/Desktop"],
    ["/tmp", "/tmp"],
    ["notes.md", "/Users/me/Projects/notes.md"],
    ["./a/../b", "/Users/me/Projects/b"],
    ["../../../..", "/"],
    ["", "/Users/me/Projects"],
  ])("%j is %j", (written, host) => {
    expect(hostPathOf(written, where)).toBe(host);
  });
});

describe("matchEntries", () => {
  const entries = [
    { kind: "file" as const, name: "docs.md", path: "/x/docs.md" },
    { kind: "folder" as const, name: "Documents", path: "/x/Documents" },
    { kind: "folder" as const, name: "Downloads", path: "/x/Downloads" },
    { kind: "folder" as const, name: ".config", path: "/x/.config" },
    {
      hidden: true,
      kind: "folder" as const,
      name: "Library",
      path: "/x/Library",
    },
    { kind: "file" as const, name: "my-docs.txt", path: "/x/my-docs.txt" },
  ];
  const names = (prefix: string) =>
    matchEntries(prefix, entries).map((entry) => entry.name);

  it("puts names the start begins first, folders ahead of files", () => {
    expect(names("do")).toEqual([
      "Documents",
      "Downloads",
      "docs.md",
      "my-docs.txt",
    ]);
  });

  it("lists every visible entry for an empty start, and hidden ones once asked", () => {
    expect(names("")).toEqual([
      "Documents",
      "Downloads",
      "docs.md",
      "my-docs.txt",
    ]);
    expect(names(".c")).toEqual([".config"]);
  });
});

describe("isSearchWords", () => {
  it.each([
    ["weather tomorrow", true],
    ["github", true],
    ["what is 1/2 of 10", true],
    ["", false],
    ["localhost:3000/callback?code=SECRET", false],
    ["jira.corp.example/browse/SEC-123", false],
    ["example.com:8443", false],
    ["user@host.example", false],
    ["Documents/tax.pdf", false],
    ["\\\\srv\\share", false],
    ["https://example.com", false],
    ["~/Documents", false],
    ["x".repeat(201), false],
  ])("%s → %s", (words, expected) => {
    expect(isSearchWords(words)).toBe(expected);
  });
});

describe("pastSearches", () => {
  const visited = [
    {
      title: "React hooks - Google Search",
      url: "https://www.google.com/search?q=React+hooks&sca_esv=1",
    },
    {
      title: "react hooks at DuckDuckGo",
      url: "https://duckduckgo.com/?q=react+hooks&ia=web",
    },
    {
      title: "Bing",
      url: "https://www.bing.com/search?form=QBLH&q=learn+react",
    },
    { title: "Inbox", url: "https://mail.google.com/mail/u/0/?q=react" },
    { title: "Google", url: "https://www.google.com/search?q=" },
  ];
  it.each([
    ["re", ["React hooks", "learn react"]],
    ["REACT H", ["React hooks"]],
    ["react hooks", []],
    ["eact", []],
    ["", []],
  ])("%j finds %j", (words, found) => {
    expect(
      pastSearches(words, visited).map(({ searched }) => searched),
    ).toEqual(found);
  });
});

describe("directoryApp", () => {
  const apps = [
    { domain: "hubspot.com", name: "HubSpot", rank: 6, tier: "featured" },
    { domain: "hubstaff.com", name: "Hubstaff", rank: 300, tier: "listed" },
    { domain: "paypal.com", name: "PayPal", rank: 20, tier: "listed" },
    {
      aliases: ["google mail"],
      domain: "gmail.com",
      name: "Gmail",
      rank: 2,
      tier: "featured",
    },
    { domain: "secret.example", name: "Secret", tier: "hidden" },
  ] as const;
  const found = (typed: string, whole = false) =>
    directoryApp(typed, apps, { whole })?.name;

  it.each([
    ["hu", undefined],
    ["hub", "HubSpot"],
    ["hubsta", "Hubstaff"],
    ["Google", "Gmail"],
    ["gmail.c", "Gmail"],
    ["www.payp", "PayPal"],
    ["secret", undefined],
    ["hub spot", undefined],
    ["paypal.com/x", undefined],
  ])("finds %s as %s", (typed, name) => {
    expect(found(typed)).toBe(name);
  });

  it.each([
    ["hubs", undefined],
    ["hubspot", "HubSpot"],
    ["HubSpot", "HubSpot"],
    ["googlemail", "Gmail"],
    ["paypal.com", undefined],
  ])("finds %s by a whole name as %s", (typed, name) => {
    expect(found(typed, true)).toBe(name);
  });
});

describe("pickedPageCompletion", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = 100 * DAY;
  const docs = { title: "Google Docs", url: "https://docs.google.com/" };
  const inbox = {
    title: "Gmail - Inbox (3)",
    url: "https://mail.google.com/mail/u/0/",
  };
  const picks = [
    { at: now - DAY, picked: `page:${docs.url}`, typed: "goo" },
    { at: now - 2 * DAY, picked: `page:${inbox.url}`, typed: "inbox" },
    {
      at: now - 3 * DAY,
      picked: "searched:google docs api",
      typed: "google d",
    },
  ];
  const complete = (typed: string, log = picks, known = [docs, inbox]) =>
    pickedPageCompletion(typed, log, known, now);

  it.each([
    // The title of a page picked for words these start.
    ["goo", { rest: "gle Docs", url: docs.url }],
    ["Goo", { rest: "gle Docs", url: docs.url }],
    // The words typed when it was picked, where the title does not start so.
    ["inb", { rest: "ox", url: inbox.url }],
    // Fewer than three letters, or words no pick goes on from.
    ["go", undefined],
    ["gooey", undefined],
    // A pick that was no page.
    ["google d", undefined],
  ])("%s finishes to %o", (typed, finished) => {
    expect(complete(typed)).toEqual(finished);
  });

  it("finishes to nothing for a page gone from history and bookmarks", () => {
    expect(complete("goo", picks, [inbox])).toBeUndefined();
  });

  it("finishes to nothing for a pick older than 30 days", () => {
    expect(
      complete("inb", [
        { at: now - 31 * DAY, picked: `page:${inbox.url}`, typed: "inbox" },
      ]),
    ).toBeUndefined();
  });
});
