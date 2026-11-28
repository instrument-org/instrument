import { describe, expect, it } from "vitest";

import {
  addressCompletion,
  bareAddress,
  isSearchWords,
  hostPathOf,
  matchEntries,
  matchNames,
  pastSearches,
  pathQuery,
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
  ])("%j finishes with %j", (typed, rest) => {
    expect(addressCompletion(typed, pages)).toBe(rest);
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
