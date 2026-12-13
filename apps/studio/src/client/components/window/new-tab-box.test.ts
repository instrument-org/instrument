import { typedPathOf } from "@/client/lib/typed-path";
import { describe, expect, it } from "vitest";

import {
  boxApp,
  boxOpens,
  boxPageRows,
  boxRowKey,
  boxRows,
  boxSearchWords,
  holdsChip,
  siteToComplete,
} from "./new-tab-box";

const visited = [
  {
    favicon: undefined,
    title: "Pull requests",
    url: "https://github.com/acme/app/pulls",
    visitCount: 1,
  },
  {
    favicon: undefined,
    title: "Issues",
    url: "https://github.com/acme/app/issues",
    visitCount: 1,
  },
  {
    favicon: undefined,
    title: "Hacker News",
    url: "https://news.ycombinator.com/",
    visitCount: 1,
  },
];

/** The app directory's services, as far as the box reads them. */
const directory = [
  {
    aliases: ["google mail"],
    domain: "mail.google.com",
    name: "Gmail",
    slug: "gmail",
    tier: "featured" as const,
  },
  {
    domain: "github.com",
    name: "GitHub",
    slug: "github",
    tier: "featured" as const,
  },
  {
    domain: "news.ycombinator.com",
    name: "Hacker News",
    slug: "hacker-news",
    tier: "listed" as const,
  },
];

/** What Return does with the words, as the box reads them on a Mac with `visited` as its history. */
function returnDoes(words: string, isSiteFinished = false) {
  const path = typedPathOf(words, "darwin");
  const site = isSiteFinished ? siteToComplete(words, visited) : undefined;
  const opens = boxOpens({ completedSite: site?.url, path, words });
  if (opens === undefined) {
    return "sends";
  }
  if (opens.kind === "path") {
    return `opens path ${opens.path.shown}`;
  }
  if (opens.kind === "site") {
    return `opens ${opens.url}`;
  }
  return `opens ${opens.address.kind === "page" ? opens.address.url : opens.address.address}`;
}

describe("what Return does in a new tab's box", () => {
  it.each([
    ["words", "compare these two plans", "sends"],
    ["one word that is no address", "pricing", "sends"],
    ["a link among words", "read https://example.com for me", "sends"],
    ["two lines", "example.com\nplease", "sends"],
    ["an address and a space", "example.com ", "sends"],
    ["an address in doubt", "node.js", "sends"],
    ["a scheme alone", "ftp://", "sends"],
    ["a slash command", "/proj", "sends"],
    ["an address alone", "example.com", "opens https://example.com/"],
    [
      "an address pasted whole",
      "https://example.com/pricing?plan=team",
      "opens https://example.com/pricing?plan=team",
    ],
    [
      "a path alone",
      "/Users/mac-user/notes.md",
      "opens path /Users/mac-user/notes.md",
    ],
    [
      "a path with an escaped space",
      "/Users/mac-user/My\\ Notes.md",
      "opens path /Users/mac-user/My Notes.md",
    ],
    ["a path and words after it", "/Users/mac-user/foo why is this", "sends"],
  ])("%s: %j %s", (_what, words, does) => {
    expect(returnDoes(words)).toBe(does);
  });

  it("opens the site the box finished one word to", () => {
    expect(returnDoes("git", true)).toBe("opens https://github.com/");
  });

  it("sends one word the box finished to no site", () => {
    expect(returnDoes("hack", true)).toBe("sends");
  });
});

describe("the rest of a site's address a new tab's box writes in", () => {
  // Newest first, as history and the bookmarks give them.
  const pages = [
    { title: "Examples", url: "https://examples.org/" },
    { title: "Pull requests", url: "https://github.com/acme/app/pulls" },
    { title: "Example Domain", url: "https://www.example.com/" },
    { title: "Old wiki", url: "http://wiki.acme.test/" },
  ];

  it.each([
    [
      "the newest site the word starts",
      "examp",
      "les.org",
      "https://examples.org/",
    ],
    [
      "a site past where two sites part",
      "example.",
      "com",
      "https://www.example.com/",
    ],
    ["a site visited by a page on it", "git", "hub.com", "https://github.com/"],
    ["a site typed with www.", "www.exa", "mples.org", "https://examples.org/"],
    ["a site on http", "wik", "i.acme.test", "http://wiki.acme.test/"],
    ["words in another case", "GIT", "hub.com", "https://github.com/"],
    [
      "a site typed with its scheme",
      "https://gi",
      "thub.com",
      "https://github.com/",
    ],
  ])("finishes %s: %j", (_what, words, rest, url) => {
    expect(siteToComplete(words, pages)).toEqual({ rest, url });
  });

  it.each([
    ["words that start no site", "zzz"],
    ["words that reach past the site into a page on it", "github.com/acme"],
    ["words with a space", "git hub"],
    ["a slash command", "/git"],
    ["a site written out whole", "github.com"],
  ])("is nothing for %s: %j", (_what, words) => {
    expect(siteToComplete(words, pages)).toBeUndefined();
  });
});

describe("the pages under a new tab's box", () => {
  const pages = [
    ...visited.map(({ title, url }) => ({ favicon: undefined, title, url })),
    {
      favicon: undefined,
      title: "https://docs.example.com/guide",
      url: "https://docs.example.com/guide",
    },
    {
      favicon: undefined,
      title: "Sign in",
      url: "https://accounts.google.com/signin?continue=https%3A%2F%2Fmail.google.com%2F",
    },
    {
      favicon: undefined,
      title: "",
      url: "http://localhost:5173/settings/http-cache",
    },
    {
      favicon: undefined,
      title: "Help desk pricing",
      url: "https://www.zendesk.com/pricing/",
    },
    {
      favicon: undefined,
      title: "Weekly report",
      url: "https://notion.so/acme/Weekly-report-1a2b",
    },
    {
      favicon: undefined,
      title: "Explore GitHub",
      url: "https://github.com/explore",
    },
  ];
  /** A row as a person reads it, the bold letters in brackets. */
  const marked = (text: string, ranges: null | number[]) => {
    let out = "";
    let at = 0;
    for (let index = 0; ranges && index + 1 < ranges.length; index += 2) {
      const start = ranges[index] ?? 0;
      const end = ranges[index + 1] ?? 0;
      out += `${text.slice(at, start)}[${text.slice(start, end)}]`;
      at = end;
    }
    return out + text.slice(at);
  };
  const rowsFor = (words: string, completedSite?: string) =>
    boxPageRows({
      completedSite,
      pages,
      path: typedPathOf(words, "darwin"),
      words,
    }).map((row) =>
      [
        row.title === "" ? undefined : marked(row.title, row.titleRanges),
        marked(row.address, row.addressRanges),
      ]
        .filter(Boolean)
        .join(" · "),
    );

  it("finds pages only where a word of their site, title or path starts, and says where", () => {
    const words = [
      "http",
      "https",
      "www",
      "https://",
      "com",
      "h",
      "ht",
      "hack",
      "ycomb",
      "acker",
      "hub",
      "a2b",
      "pricing",
      "report",
      "settings",
      "github.com/acme/app/p",
      "https://git",
      "git hub",
      "/proj",
      "/Users/mac-user/notes.md",
      "",
    ];
    expect(Object.fromEntries(words.map((word) => [word, rowsFor(word)])))
      .toMatchInlineSnapshot(`
      {
        "": [],
        "/Users/mac-user/notes.md": [],
        "/proj": [],
        "a2b": [],
        "acker": [],
        "com": [],
        "git hub": [],
        "github.com/acme/app/p": [
          "Pull requests · [github.com/acme/app/p]ulls",
        ],
        "h": [
          "[H]acker News · news.ycombinator.com",
          "[H]elp desk pricing · zendesk.com/pricing",
          "localhost:5173/settings/[h]ttp-cache",
        ],
        "hack": [
          "[Hack]er News · news.ycombinator.com",
        ],
        "ht": [
          "localhost:5173/settings/[ht]tp-cache",
        ],
        "http": [],
        "https": [],
        "https://": [],
        "https://git": [
          "Pull requests · [git]hub.com/acme/app/pulls",
          "Issues · [git]hub.com/acme/app/issues",
          "Explore [Git]Hub · [git]hub.com/explore",
        ],
        "hub": [],
        "pricing": [
          "Help desk [pricing] · zendesk.com/[pricing]",
        ],
        "report": [
          "Weekly [report] · notion.so/acme/Weekly-[report]-1a2b",
        ],
        "settings": [
          "localhost:5173/[settings]/http-cache",
        ],
        "www": [],
        "ycomb": [
          "Hacker News · news.[ycomb]inator.com",
        ],
      }
    `);
  });

  it("leaves out the site the box finished the word to", () => {
    expect(rowsFor("git", "https://github.com/")).toMatchInlineSnapshot(`
      [
        "Pull requests · [git]hub.com/acme/app/pulls",
        "Issues · [git]hub.com/acme/app/issues",
        "Explore [Git]Hub · [git]hub.com/explore",
      ]
    `);
  });

  it("lists at most four", () => {
    const many = Array.from({ length: 6 }, (_, at) => ({
      favicon: undefined,
      title: `Docs ${at}`,
      url: `https://docs${at}.test/`,
    }));
    expect(
      boxPageRows({ pages: many, path: undefined, words: "docs" }),
    ).toHaveLength(4);
  });
});

describe("what a new tab's box searches the web for", () => {
  it.each([
    ["one word", "pricing", "pricing"],
    ["several words", "zendesk pricing ", "zendesk pricing"],
    ["an address in doubt", "node.js", "node.js"],
    ["words with a slash in them", "and/or rules", "and/or rules"],
    ["nothing", " ", undefined],
    ["two lines", "zendesk\npricing", undefined],
    ["an address", "zendesk.com/pricing", "zendesk.com/pricing"],
    [
      "a path",
      "~/Documents/competitor-prices.csv",
      "~/Documents/competitor-prices.csv",
    ],
    ["a slash command", "/proj", undefined],
    ["a slash after words", "draft it with /wri", undefined],
    ["a link among words", "read [this](https://example.com)", undefined],
  ])("%s: %j", (_what, words, search) => {
    expect(boxSearchWords(words)).toBe(search);
  });
});

describe("the rows under a new tab's box", () => {
  /** Each row top to bottom, as what Return does while it is lit. */
  const rowsFor = (words: string) => {
    const path = typedPathOf(words, "darwin");
    const opens = boxOpens({ path, words });
    return boxRows({
      app: boxApp({ apps: directory, path, words }),
      hasChip: holdsChip(words),
      // Issues is open in a tab of the window's Work group.
      openTabOf: (url) =>
        url === "https://github.com/acme/app/issues"
          ? { group: "Work", id: "issues" }
          : undefined,
      opens,
      pages: boxPageRows({ pages: visited, path, words }),
      search: boxSearchWords(words) !== undefined,
    }).map((row) => {
      switch (row.kind) {
        case "chat": {
          return "start a chat: sends";
        }
        case "go": {
          return `go: ${returnDoes(words)}`;
        }
        case "app": {
          return `app: opens ${row.app.domain}`;
        }
        case "page": {
          return row.openTab
            ? `page: opens ${row.row.page.url}, Switch to tab ${row.openTab.id} in ${row.openTab.group}`
            : `page: opens ${row.row.page.url}`;
        }
        case "search": {
          return "search the web";
        }
      }
    });
  };

  it("lead with what Return does from the box, start a chat right under an address, and end with a search", () => {
    const table = [
      "",
      "tomato soup recipe",
      "simple",
      "simple.wiki",
      "simple.wikipedia",
      "simple.wikipedia.org/wiki/Tomato",
      "acme",
      "gmail",
      "googlemail",
      "gma",
      "github",
      "hackernews",
      "~/Documents",
      "read [this](https://example.com)",
      "two\nlines",
    ].map((words) => [JSON.stringify(words), ...rowsFor(words)].join("\n  "));
    expect(`\n${table.join("\n")}\n`).toMatchInlineSnapshot(`
      "
      ""
      "tomato soup recipe"
        start a chat: sends
        search the web
      "simple"
        start a chat: sends
        search the web
      "simple.wiki"
        go: opens https://simple.wiki/
        start a chat: sends
        search the web
      "simple.wikipedia"
        start a chat: sends
        search the web
      "simple.wikipedia.org/wiki/Tomato"
        go: opens https://simple.wikipedia.org/wiki/Tomato
        start a chat: sends
        search the web
      "acme"
        start a chat: sends
        page: opens https://github.com/acme/app/pulls
        page: opens https://github.com/acme/app/issues, Switch to tab issues in Work
        search the web
      "gmail"
        start a chat: sends
        app: opens mail.google.com
        search the web
      "googlemail"
        start a chat: sends
        app: opens mail.google.com
        search the web
      "gma"
        start a chat: sends
        search the web
      "github"
        start a chat: sends
        page: opens https://github.com/acme/app/pulls
        page: opens https://github.com/acme/app/issues, Switch to tab issues in Work
        search the web
      "hackernews"
        start a chat: sends
        app: opens news.ycombinator.com
        search the web
      "~/Documents"
        go: opens path ~/Documents
        start a chat: sends
        search the web
      "read [this](https://example.com)"
        start a chat: sends
      "two\\nlines"
      "
    `);
  });
});

describe("boxRowKey", () => {
  it("finds the lit page again after the pages under the box are ranked again", () => {
    const pages = boxPageRows({
      pages: visited,
      path: undefined,
      words: "git",
    });
    expect(pages.length).toBeGreaterThan(1);
    const rowsOf = (ranked: typeof pages) =>
      boxRows({
        hasChip: false,
        opens: undefined,
        pages: ranked,
        search: true,
      });
    const before = rowsOf(pages);
    const lit = before.find((row) => row.kind === "page")!;
    const after = rowsOf(pages.toReversed());
    const found = after.find((row) => boxRowKey(row) === boxRowKey(lit));
    expect(found).toEqual(lit);
  });
});
