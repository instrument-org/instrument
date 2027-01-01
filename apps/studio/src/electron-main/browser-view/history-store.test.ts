import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceBrowserDir: () => "/unused",
}));

import {
  createHistoryStore,
  rewriteRecentFiles,
  touchesPage,
} from "./history-store";

const HOUR = 60 * 60 * 1000;

function store() {
  return createHistoryStore(":memory:");
}

describe("history store", () => {
  it("counts only the person's visible visits, and unhides a page on a later visible one", () => {
    const history = store();
    const agent = history.addVisit({
      actor: "agent",
      at: 1,
      transition: "link",
      url: "https://a.test/",
    });
    expect(history.recent(10)).toEqual([]);
    const hidden = history.addVisit({
      actor: "user",
      at: 2,
      transition: "link",
      url: "https://a.test/",
    });
    history.hideVisit(hidden, "redirect");
    expect(history.recent(10)).toEqual([]);
    history.addVisit({
      actor: "user",
      at: 3,
      transition: "typed",
      url: "https://a.test/",
    });
    history.setTitle([agent], "A");
    expect(history.recent(10)).toEqual([
      {
        at: 3,
        title: "A",
        typedCount: 1,
        url: "https://a.test/",
        visitCount: 1,
      },
    ]);
  });

  it("finds the person's pages with every word in the title or address, in either case", () => {
    const history = store();
    const visit = (url: string, title: string, actor: "agent" | "user") => {
      const id = history.addVisit({ actor, at: 1, transition: "link", url });
      history.setTitle([id], title);
    };
    visit("https://lanterns.example/tickets", "Festival Tickets", "user");
    visit("https://lanterns.example/map", "Festival Map", "user");
    visit("https://kites.example/", "Festival Kites", "agent");

    const urls = (words: string[]) =>
      history.matching(words, 10).map((page) => page.url);
    expect(urls(["festival", "LANTERNS"]).toSorted()).toEqual([
      "https://lanterns.example/map",
      "https://lanterns.example/tickets",
    ]);
    expect(urls(["festival", "tickets"])).toEqual([
      "https://lanterns.example/tickets",
    ]);
    expect(urls(["kites"])).toEqual([]);
  });

  it("knows the title of a page an agent opened, with or without a closing slash", () => {
    const history = store();
    const visit = history.addVisit({
      actor: "agent",
      at: 1,
      transition: "link",
      url: "https://a.test/page",
    });
    history.setTitle([visit], "A page");
    expect(history.titleOf("https://a.test/page")).toBe("A page");
    expect(history.titleOf("https://a.test/page/")).toBe("A page");
    expect(history.titleOf("https://a.test/other")).toBeUndefined();
  });

  it("knows a title asked of a page a sent message linked to, until history is cleared", () => {
    const history = store();
    history.setFetchedTitle("https://a.test/page", "Asked", 5);
    expect(history.titleOf("https://a.test/page")).toBe("Asked");
    history.clear(10);
    expect(history.titleOf("https://a.test/page")).toBe("Asked");
    history.clear(5);
    expect(history.titleOf("https://a.test/page")).toBeUndefined();
  });

  it("prefers the title a tab saw over one asked for", () => {
    const history = store();
    history.setFetchedTitle("https://a.test/", "Asked", 1);
    const visit = history.addVisit({
      actor: "user",
      at: 2,
      transition: "link",
      url: "https://a.test/",
    });
    history.setTitle([visit], "Seen");
    expect(history.titleOf("https://a.test/")).toBe("Seen");
  });

  it("knows no title for a page that only failed to load", () => {
    const history = store();
    const visit = history.addVisit({
      actor: "user",
      at: 1,
      transition: "link",
      url: "https://a.test/",
    });
    history.setTitle([visit], "Not Found");
    history.hideVisit(visit, "error");
    expect(history.titleOf("https://a.test/")).toBeUndefined();
  });

  it("keeps a page visible elsewhere when one of its visits turns out to be a redirect", () => {
    const history = store();
    history.addVisit({
      actor: "user",
      at: 1,
      transition: "link",
      url: "https://a.test/",
    });
    const later = history.addVisit({
      actor: "user",
      at: 2,
      transition: "link",
      url: "https://a.test/",
    });
    history.hideVisit(later, "redirect");
    expect(history.recent(10).map((page) => [page.url, page.at])).toEqual([
      ["https://a.test/", 1],
    ]);
  });

  it("summarizes and clears from a time, taking agent visits and emptied pages with it", () => {
    const history = store();
    const visit = (url: string, at: number, actor: "agent" | "user" = "user") =>
      history.addVisit({ actor, at, transition: "link", url });
    visit("https://old.test/", 1 * HOUR);
    visit("https://b.test/one", 5 * HOUR);
    visit("https://b.test/two", 6 * HOUR);
    visit("https://c.test/", 7 * HOUR);
    visit("https://agent.test/", 8 * HOUR, "agent");
    expect(history.summary(4 * HOUR)).toEqual({
      count: 3,
      hosts: ["b.test", "c.test"],
    });
    expect(history.summary()).toEqual({
      count: 4,
      hosts: ["b.test", "c.test", "old.test"],
    });
    expect(history.clear(4 * HOUR)).toEqual({ removed: 4 });
    expect(history.recent(10).map((page) => page.url)).toEqual([
      "https://old.test/",
    ]);
    expect(history.clear()).toEqual({ removed: 1 });
    expect(history.summary()).toEqual({ count: 0, hosts: [] });
  });

  // A tab that was open through a clear still holds its visit's id and later
  // hides or retitles it; a page visited since must not have taken that id.
  it("never gives a cleared visit's id to a later visit", () => {
    const history = store();
    const cleared = history.addVisit({
      actor: "user",
      at: 2 * HOUR,
      transition: "link",
      url: "https://a.test/",
    });
    history.clear(HOUR);
    history.addVisit({
      actor: "user",
      at: 3 * HOUR,
      transition: "link",
      url: "https://b.test/",
    });
    history.hideVisit(cleared, "redirect");
    history.setTitle([cleared], "A");
    expect(history.recent(10)).toMatchObject([
      { title: "", url: "https://b.test/" },
    ]);
  });

  it("removes a page from the person's history", () => {
    const history = store();
    history.addVisit({
      actor: "user",
      at: 1,
      transition: "link",
      url: "https://a.test/",
    });
    history.remove("https://a.test/");
    expect(history.recent(10)).toEqual([]);
    expect(history.summary()).toEqual({ count: 0, hosts: [] });
  });

  it("knows the icon a page named, and keeps its picture only while a page names it", () => {
    const history = store();
    const icon = { bytes: Buffer.from("png"), type: "image/png" };
    expect(history.keepIcon("https://a.test/i.png", icon, 1)).toBe(false);
    history.addVisit({
      actor: "user",
      at: 1,
      transition: "link",
      url: "https://a.test/doc",
    });
    history.setFavicon("https://a.test/doc", "https://a.test/i.png");
    expect(history.pageIcon("https://a.test/doc/")).toEqual({
      iconUrl: "https://a.test/i.png",
    });
    expect(history.keepIcon("https://a.test/i.png", icon, 2)).toBe(true);
    expect(history.keepIcon("https://a.test/i.png", icon, 3)).toBe(false);
    expect(history.pageIcon("https://a.test/doc")).toEqual({
      icon,
      iconUrl: "https://a.test/i.png",
    });
    expect(history.pageIcon("https://a.test/other")).toBeUndefined();
    history.clear();
    expect(history.pageIcon("https://a.test/doc")).toBeUndefined();
    history.addVisit({
      actor: "user",
      at: 4,
      transition: "link",
      url: "https://a.test/doc",
    });
    history.setFavicon("https://a.test/doc", "https://a.test/i.png");
    expect(history.pageIcon("https://a.test/doc")).toEqual({
      iconUrl: "https://a.test/i.png",
    });
  });

  it("keeps a bookmarked page's icon through a clear and a removal, off every history surface", () => {
    const history = createHistoryStore(":memory:", {
      pinnedUrls: () => ["https://a.test/doc"],
    });
    const icon = { bytes: Buffer.from("png"), type: "image/png" };
    for (const url of ["https://a.test/doc", "https://a.test/other"]) {
      history.addVisit({ actor: "user", at: 1, transition: "typed", url });
      history.setFavicon(url, `${url}.png`);
      history.keepIcon(`${url}.png`, icon, 1);
    }
    history.clear();
    expect(history.pageIcon("https://a.test/doc")).toEqual({
      icon,
      iconUrl: "https://a.test/doc.png",
    });
    expect(history.pageIcon("https://a.test/other")).toBeUndefined();
    expect(history.recent(10)).toEqual([]);
    expect(history.significant(10, 1)).toEqual([]);
    history.addVisit({
      actor: "user",
      at: 2,
      transition: "link",
      url: "https://a.test/doc",
    });
    history.remove("https://a.test/doc");
    expect(history.pageIcon("https://a.test/doc")?.icon).toEqual(icon);
    expect(history.recent(10)).toEqual([]);
  });

  it("lists the pages visited by who visited them, read again once a visit is added or hidden", () => {
    const history = store();
    const visit = (actor: "agent" | "user", at: number) =>
      history.addVisit({
        actor,
        at,
        transition: "link",
        url: "https://a.test/",
      });
    const pages = () =>
      history
        .visitedPages()
        .map(
          ({ actor, at, count }) =>
            `${actor} ${at.toString()} x${count.toString()}`,
        )
        .toSorted();
    visit("user", 1);
    visit("user", 2);
    expect(pages()).toEqual(["user 2 x2"]);
    const agent = visit("agent", 3);
    expect(pages()).toEqual(["agent 3 x1", "user 2 x2"]);
    history.hideVisit(agent, "redirect");
    expect(pages()).toEqual(["user 2 x2"]);
  });

  it("lists the person's visits to a page once per day since a time, leaving out agents', hidden ones and ones opened from an app's page", () => {
    const history = store();
    // Local times, as the days are this computer's.
    const day = (date: number, hour: number) =>
      new Date(2026, 11, date, hour).getTime();
    const visit = (
      at: number,
      {
        actor = "user",
        transition = "link",
      }: { actor?: "agent" | "user"; transition?: "app_home" | "link" } = {},
    ) => history.addVisit({ actor, at, transition, url: "https://a.test/" });
    visit(day(1, 9));
    visit(day(3, 9));
    visit(day(5, 9));
    visit(day(5, 18));
    visit(day(6, 9), { actor: "agent" });
    visit(day(7, 9), { transition: "app_home" });
    history.hideVisit(visit(day(8, 9)), "redirect");
    expect(
      history.personVisitDays(day(2, 0)).toSorted((a, b) => a.at - b.at),
    ).toEqual([
      { at: day(3, 9), url: "https://a.test/" },
      { at: day(5, 18), url: "https://a.test/" },
    ]);
  });

  it("completes only to significant pages: typed, visited often, or lately", () => {
    const history = store();
    const now = 30 * 24 * HOUR;
    const visit = (url: string, at: number, typed = false) =>
      history.addVisit({
        actor: "user",
        at,
        transition: typed ? "typed" : "link",
        url,
      });
    visit("https://typed.test/", 1, true);
    for (const at of [1, 2, 3, 4]) {
      visit("https://often.test/", at);
    }
    visit("https://once-long-ago.test/", 5);
    visit("https://lately.test/", now - HOUR);
    expect(history.significant(10, now).map((page) => page.url)).toEqual([
      "https://typed.test/",
      "https://often.test/",
      "https://lately.test/",
    ]);
  });

  it("counts only the last 90 days of visits toward completing, ranked before the limit", () => {
    const history = store();
    const DAY = 24 * HOUR;
    const now = 200 * DAY;
    const visit = (url: string, at: number, typed = false) =>
      history.addVisit({
        actor: "user",
        at,
        transition: typed ? "typed" : "link",
        url,
      });
    // Typed often long ago, then once lately: only the late visit counts.
    for (let n = 0; n < 40; n++) {
      visit("https://old-favorite.test/", 10 * DAY + n, true);
    }
    visit("https://old-favorite.test/", now - 100 * DAY - 1);
    visit("https://old-favorite.test/", now - 80 * DAY, true);
    for (let n = 0; n < 3; n++) {
      visit("https://new-favorite.test/", now - 10 * DAY + n, true);
    }
    // Typed only long ago: not completed at all.
    visit("https://gone.test/", 20 * DAY, true);
    // A crowd of pages visited lately, each newer than the favorites.
    for (let n = 0; n < 20; n++) {
      visit(`https://crowd.test/${n.toString()}`, now - HOUR + n);
    }
    const pages = history.significant(3, now);
    expect(
      pages.map(({ typedCount, url }) => `${url} ${typedCount.toString()}`),
    ).toEqual([
      "https://new-favorite.test/ 3",
      "https://old-favorite.test/ 1",
      "https://crowd.test/19 0",
    ]);
  });
});

describe("opened files", () => {
  it("lists each file once, most recently opened first, counting its opens", () => {
    const history = store();
    history.addFileOpen({ at: 1, path: "/a/one.txt", via: "tab" });
    history.addFileOpen({ at: 2, path: "/a/two.txt", via: "external" });
    history.addFileOpen({ at: 3, path: "/a/one.txt", via: "tab" });
    expect(history.openedFiles(10)).toEqual([
      { at: 3, openCount: 2, path: "/a/one.txt" },
      { at: 2, openCount: 1, path: "/a/two.txt" },
    ]);
    expect(history.openedFiles(1)).toHaveLength(1);
  });

  it("finds files by words across the name and its own folder, not the folders above", () => {
    const history = store();
    history.addFileOpen({ at: 1, path: "/home/Recipes/Soup.md", via: "tab" });
    history.addFileOpen({ at: 2, path: "/recipes/old/soup.md", via: "tab" });
    expect(
      history
        .openedFilesMatching(["recipes", "SOUP"], 10)
        .map((file) => file.path),
    ).toEqual(["/home/Recipes/Soup.md"]);
  });

  it("follows a renamed file and every file under a moved folder, and leaves a sibling with the same prefix", () => {
    const history = store();
    history.addFileOpen({
      at: 1,
      path: path.resolve("/a/doc.txt"),
      via: "tab",
    });
    history.addFileOpen({
      at: 2,
      path: path.resolve("/a/sub/deep.txt"),
      via: "tab",
    });
    history.addFileOpen({
      at: 3,
      path: path.resolve("/ab/other.txt"),
      via: "tab",
    });
    history.moveFiles([
      { from: path.resolve("/a/doc.txt"), to: path.resolve("/a/renamed.txt") },
    ]);
    history.moveFiles([{ from: path.resolve("/a"), to: path.resolve("/b") }]);
    expect(history.openedFiles(10).map((file) => file.path)).toEqual([
      path.resolve("/ab/other.txt"),
      path.resolve("/b/sub/deep.txt"),
      path.resolve("/b/renamed.txt"),
    ]);
  });

  it("keeps the moved file's history where a file was already recorded at the new path", () => {
    const history = store();
    history.addFileOpen({ at: 1, path: "/a/old.txt", via: "tab" });
    history.addFileOpen({ at: 2, path: "/a/new.txt", via: "tab" });
    history.moveFiles([{ from: "/a/old.txt", to: "/a/new.txt" }]);
    expect(history.openedFiles(10)).toEqual([
      { at: 1, openCount: 1, path: "/a/new.txt" },
    ]);
  });

  it("clears the opens from a time, keeping a file's earlier ones and its count", () => {
    const history = store();
    history.addFileOpen({ at: 1, path: "/a/one.txt", via: "tab" });
    history.addFileOpen({ at: 5, path: "/a/one.txt", via: "external" });
    history.addFileOpen({ at: 6, path: "/a/two.txt", via: "tab" });
    expect(history.clearFileOpens(5)).toEqual({ removed: 2 });
    expect(history.openedFiles(10)).toEqual([
      { at: 1, openCount: 1, path: "/a/one.txt" },
    ]);
    expect(
      history.personHistory({ limit: 10, since: 0, until: 10 }),
    ).toHaveLength(1);
    history.clearFileOpens();
    expect(history.openedFiles(10)).toEqual([]);
  });

  it("is left alone by clearing browsing history", () => {
    const history = store();
    history.addFileOpen({ at: 1, path: "/a/one.txt", via: "tab" });
    history.clear();
    expect(history.openedFiles(10)).toHaveLength(1);
  });
});

describe("what is removed", () => {
  const WORD = "zanzibar";
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "history-wiped-"));
    file = path.join(dir, "history.db");
  });
  afterEach(() => {
    fs.rmSync(dir, { force: true, recursive: true });
  });

  /** Whether any file of the history still has the word somewhere in its bytes. */
  const hasWord = () =>
    fs
      .readdirSync(dir)
      .some((name) => fs.readFileSync(path.join(dir, name)).includes(WORD));

  type History = ReturnType<typeof createHistoryStore>;
  const url = `https://a.test/${WORD}`;
  it.each<[string, (history: History) => void]>([
    [
      "clearing",
      (history) => {
        history.clear();
        history.clearFileOpens();
      },
    ],
    [
      "clearing from a time",
      (history) => {
        history.clear(5);
        history.clearFileOpens(5);
      },
    ],
    [
      "removing what Activity showed",
      (history) => {
        history.removeOpenings([
          { at: 10, kind: "page", since: 10, url },
          { at: 10, kind: "file", path: `/a/${WORD}.pdf`, since: 10 },
        ]);
      },
    ],
    [
      "removing a page",
      (history) => {
        history.clearFileOpens();
        history.remove(url);
      },
    ],
  ])("is in none of the file's bytes after %s", (_name, take) => {
    const history = createHistoryStore(file);
    history.addVisit({ actor: "user", at: 10, transition: "link", url });
    history.addFileOpen({ at: 10, path: `/a/${WORD}.pdf`, via: "tab" });
    expect(hasWord()).toBe(true);

    take(history);
    expect(hasWord()).toBe(false);
    history.close();
    expect(hasWord()).toBe(false);
  });

  it("goes from the free pages of a file that didn't zero them, on clearing all", () => {
    createHistoryStore(file).close();
    const old = new DatabaseSync(file);
    old.exec("PRAGMA secure_delete = OFF");
    old
      .prepare("INSERT INTO urls (url) VALUES (?)")
      .run(`${url}?${"x".repeat(9000)}`);
    old.exec("DELETE FROM urls");
    old.close();
    expect(hasWord()).toBe(true);

    const history = createHistoryStore(file);
    history.clear();
    expect(hasWord()).toBe(false);
    history.close();
  });
});

describe("what the person did, as the activity readers take it", () => {
  it("lists their visible visits and the files they opened in a range, newest first", () => {
    const history = store();
    const visit = (url: string, at: number, actor: "agent" | "user" = "user") =>
      history.addVisit({ actor, at, transition: "link", url });
    visit("https://before.test/", 1);
    const titled = visit("https://irs.test/refunds", 10);
    history.setTitle([titled], "Where's My Refund?");
    visit("https://agent.test/", 11, "agent");
    history.hideVisit(visit("https://hop.test/", 12), "redirect");
    history.addFileOpen({ at: 13, path: "/a/w2.pdf", via: "tab" });
    history.addFileOpen({
      app: "Preview",
      at: 14,
      path: "/a/1099.pdf",
      via: "external",
    });
    history.addFileOpen({ at: 15, path: "/a/budget.xlsx", via: "external" });
    history.addFileOpen({ at: 99, path: "/a/later.txt", via: "tab" });

    expect(history.personHistory({ limit: 10, since: 10, until: 15 }))
      .toMatchInlineSnapshot(`
        [
          {
            "at": "1970-01-01T00:00:00.015Z",
            "kind": "open-with",
            "path": "/a/budget.xlsx",
          },
          {
            "app": "Preview",
            "at": "1970-01-01T00:00:00.014Z",
            "kind": "open-with",
            "path": "/a/1099.pdf",
          },
          {
            "at": "1970-01-01T00:00:00.013Z",
            "kind": "file",
            "path": "/a/w2.pdf",
          },
          {
            "at": "1970-01-01T00:00:00.010Z",
            "kind": "page",
            "title": "Where's My Refund?",
            "url": "https://irs.test/refunds",
          },
        ]
      `);
    expect(
      history.personHistory({ limit: 1, since: 10, until: 15 }),
    ).toHaveLength(1);
  });

  it("gives a history made before external opens kept their app the column it lacks", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "history-app-"));
    const file = path.join(dir, "history.db");
    try {
      const old = new DatabaseSync(file);
      old.exec(
        "CREATE TABLE file_opens (id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL, at INTEGER NOT NULL, via TEXT NOT NULL) STRICT; PRAGMA user_version = 2;",
      );
      old.exec(
        "CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, open_count INTEGER NOT NULL DEFAULT 0, last_open INTEGER NOT NULL) STRICT;",
      );
      old.exec(
        "INSERT INTO files (path, open_count, last_open) VALUES ('/a/kept.txt', 1, 5); INSERT INTO file_opens (file_id, at, via) VALUES (1, 5, 'tab');",
      );
      old.close();

      const history = createHistoryStore(file);
      history.addFileOpen({
        app: "Numbers",
        at: 6,
        path: "/a/b.xlsx",
        via: "external",
      });
      expect(history.personHistory({ limit: 10, since: 0, until: 10 })).toEqual(
        [
          {
            app: "Numbers",
            at: new Date(6).toISOString(),
            kind: "open-with",
            path: "/a/b.xlsx",
          },
          { at: new Date(5).toISOString(), kind: "file", path: "/a/kept.txt" },
        ],
      );
      history.close();
    } finally {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("taking openings out of Activity", () => {
  it("removes a page's visits and a file's opens in the window named", () => {
    const history = store();
    const visit = (url: string, at: number) =>
      history.addVisit({ actor: "user", at, transition: "link", url });
    visit("https://irs.test/", 10);
    visit("https://irs.test/", 50);
    visit("https://irs.test/", 90);
    visit("https://other.test/", 60);
    history.addFileOpen({ at: 20, path: "/a/w2.pdf", via: "tab" });
    history.addFileOpen({ at: 70, path: "/a/w2.pdf", via: "tab" });
    history.addFileOpen({
      app: "Preview",
      at: 80,
      path: "/a/w2.pdf",
      via: "external",
    });

    expect(
      history.removeOpenings([
        { at: 90, kind: "page", since: 50, url: "https://irs.test/" },
        { at: 70, kind: "file", path: "/a/w2.pdf", since: 20 },
      ]),
    ).toEqual({ removed: 4 });
    expect(
      history
        .personHistory({ limit: 10, since: 0, until: 100 })
        .map((each) => ({
          at: Date.parse(each.at),
          kind: each.kind,
        })),
    ).toEqual([
      { at: 80, kind: "open-with" },
      { at: 60, kind: "page" },
      { at: 10, kind: "page" },
    ]);
  });
});

describe("taking another app's open out of Activity", () => {
  it("leaves the same file's open in another app the minute before", () => {
    const history = store();
    history.addFileOpen({
      app: "Preview",
      at: 10,
      path: "/a/r.pdf",
      via: "external",
    });
    history.addFileOpen({
      app: "Acrobat",
      at: 40,
      path: "/a/r.pdf",
      via: "external",
    });
    history.removeOpenings([
      { app: "Acrobat", at: 40, kind: "open-with", path: "/a/r.pdf", since: 0 },
    ]);
    expect(
      history.personHistory({ limit: 10, since: 0, until: 100 }),
    ).toMatchObject([{ app: "Preview", kind: "open-with" }]);
  });
});

describe("what a write tells live readers", () => {
  it("names the pages it touched, says files apart, and says nothing for a write that changed nothing", () => {
    const history = store();
    const told: unknown[] = [];
    history.changes.subscribe("pages", (change) => {
      told.push(change);
    });
    history.changes.subscribe("files", () => {
      told.push("files");
    });
    const first = history.addVisit({
      actor: "agent",
      at: 1,
      transition: "link",
      url: "https://a.test/",
    });
    const second = history.addVisit({
      actor: "user",
      at: 2,
      transition: "link",
      url: "https://b.test/",
    });
    history.setTitle([first, second], "Same");
    history.setTitle([first, second], "Same");
    history.hideVisit(second, "redirect");
    history.setFavicon("https://a.test/", "data:,");
    history.setFetchedTitle("https://c.test/", "C", 3);
    history.remove("https://b.test/");
    history.addFileOpen({
      at: 4,
      path: path.resolve("/a/doc.txt"),
      via: "tab",
    });
    history.moveFiles([{ from: path.resolve("/a"), to: path.resolve("/b") }]);
    history.clear();
    expect(told).toMatchInlineSnapshot(`
      [
        {
          "urls": [
            "https://a.test/",
          ],
        },
        {
          "urls": [
            "https://b.test/",
          ],
        },
        {
          "urls": [
            "https://a.test/",
            "https://b.test/",
          ],
        },
        {
          "urls": [
            "https://b.test/",
          ],
        },
        {
          "urls": [
            "https://a.test/",
          ],
        },
        {
          "urls": [
            "https://c.test/",
          ],
        },
        {
          "urls": [
            "https://b.test/",
          ],
        },
        "files",
        "files",
        {},
      ]
    `);
  });

  it.each([
    [{ urls: ["https://a.test/page"] }, "https://a.test/page/", true],
    [{ urls: ["https://a.test/page/"] }, "https://a.test/page", true],
    [{ urls: ["https://a.test/other"] }, "https://a.test/page", false],
    [{}, "https://a.test/page", true],
  ])("takes %o as touching %s: %s", (change, url, touches) => {
    expect(touchesPage(change, url)).toBe(touches);
  });
});

describe("what an extension reads of the person's history", () => {
  it("lists only the person's visible visits and pages, never an agent's or a hidden one", () => {
    const history = store();
    const typed = history.addVisit({
      actor: "user",
      at: 1 * HOUR,
      transition: "typed",
      url: "https://a.test/",
    });
    const hiddenStep = history.addVisit({
      actor: "user",
      at: 2 * HOUR,
      fromVisit: typed,
      transition: "link",
      url: "https://hop.test/",
    });
    history.hideVisit(hiddenStep, "redirect");
    history.addVisit({
      actor: "user",
      at: 2 * HOUR + 1,
      fromVisit: hiddenStep,
      isClientRedirect: true,
      transition: "link",
      url: "https://b.test/",
    });
    history.addVisit({
      actor: "agent",
      at: 3 * HOUR,
      transition: "link",
      url: "https://agent.test/",
    });
    history.addVisit({
      actor: "agent",
      at: 4 * HOUR,
      transition: "link",
      url: "https://a.test/",
    });
    history.addVisit({
      actor: "user",
      at: 5 * HOUR,
      fromVisit: typed,
      transition: "back_forward",
      url: "https://a.test/",
    });
    history.addFileOpen({ at: 6 * HOUR, path: "/a/doc.txt", via: "tab" });
    expect(
      history.personPages(0, 10 * HOUR).map((page) => ({
        url: page.url,
        visits: page.visitCount,
      })),
    ).toEqual([
      { url: "https://a.test/", visits: 2 },
      { url: "https://b.test/", visits: 1 },
    ]);
    expect(
      history.personPages(2 * HOUR, 3 * HOUR).map((page) => page.url),
    ).toEqual(["https://b.test/"]);
    expect(history.personPage("https://agent.test/")).toBeUndefined();
    expect(history.personPage("https://hop.test/")).toBeUndefined();
    expect(
      history
        .personVisits("https://a.test/")
        .map(({ at, fromVisit, steppedFrom, transition }) => ({
          at: at / HOUR,
          fromVisit,
          steppedFrom,
          transition,
        })),
    ).toEqual([
      {
        at: 1,
        fromVisit: undefined,
        steppedFrom: undefined,
        transition: "typed",
      },
      {
        at: 5,
        fromVisit: typed,
        steppedFrom: "link",
        transition: "back_forward",
      },
    ]);
    // The redirect it came through is hidden, so it names no referrer.
    expect(history.personVisits("https://b.test/")[0]).not.toHaveProperty(
      "fromVisit",
    );
    expect(history.personVisits("https://agent.test/")).toEqual([]);
  });

  it("tells each visible visit of the person's, and the pages a removal or clear takes off their history", () => {
    const history = store();
    const told: unknown[] = [];
    history.changes.subscribe("visited", (visit) => {
      told.push(["visited", visit.url]);
    });
    history.changes.subscribe("removed", (removed) => {
      told.push(["removed", removed]);
    });
    const visit = (url: string, at: number, actor: "agent" | "user" = "user") =>
      history.addVisit({ actor, at, transition: "link", url });
    visit("https://a.test/", 1 * HOUR);
    visit("https://a.test/", 5 * HOUR);
    visit("https://b.test/", 2 * HOUR);
    visit("https://c.test/", 3 * HOUR);
    visit("https://d.test/", 4 * HOUR);
    visit("https://agent.test/", 2 * HOUR, "agent");
    history.addVisit({
      actor: "user",
      at: 2 * HOUR,
      hiddenBy: "error",
      transition: "link",
      url: "https://error.test/",
    });
    // a.test keeps its visit at 5 hours, so only b.test leaves the history.
    history.clear(0, 3 * HOUR);
    history.remove("https://c.test/");
    // Nothing visible left at c.test to remove.
    history.remove("https://c.test/");
    history.removeOpenings([
      { at: 4 * HOUR, kind: "page", since: 4 * HOUR, url: "https://d.test/" },
    ]);
    history.clear();
    expect(told).toMatchInlineSnapshot(`
      [
        [
          "visited",
          "https://a.test/",
        ],
        [
          "visited",
          "https://a.test/",
        ],
        [
          "visited",
          "https://b.test/",
        ],
        [
          "visited",
          "https://c.test/",
        ],
        [
          "visited",
          "https://d.test/",
        ],
        [
          "removed",
          {
            "allHistory": false,
            "urls": [
              "https://b.test/",
            ],
          },
        ],
        [
          "removed",
          {
            "allHistory": false,
            "urls": [
              "https://c.test/",
            ],
          },
        ],
        [
          "removed",
          {
            "allHistory": false,
            "urls": [
              "https://d.test/",
            ],
          },
        ],
        [
          "removed",
          {
            "allHistory": true,
            "urls": [],
          },
        ],
      ]
    `);
  });
});

describe("the recent files after a move the app made", () => {
  let browserDir: string;

  beforeEach(() => {
    browserDir = fs.mkdtempSync(path.join(os.tmpdir(), "history-moves-"));
  });

  afterEach(() => {
    fs.rmSync(browserDir, { force: true, recursive: true });
  });

  function openFiles(...paths: string[]) {
    const history = createHistoryStore(path.join(browserDir, "history.db"));
    for (const [index, filePath] of paths.entries()) {
      history.addFileOpen({ at: index + 1, path: filePath, via: "tab" });
    }
    history.close();
  }

  function recents(): string[] {
    const history = createHistoryStore(path.join(browserDir, "history.db"));
    const paths = history.openedFiles(10).map((file) => file.path);
    history.close();
    return paths;
  }

  it("keeps a row's history under where the folder went, and leaves one outside it", () => {
    openFiles(
      path.resolve("/data/workspace/Chats/Dishwashers/notes.md"),
      path.resolve("/Users/sam/tax.pdf"),
    );

    const done = rewriteRecentFiles(browserDir, [
      {
        from: path.resolve("/data/workspace"),
        to: path.resolve("/Users/sam/Documents/Instrument"),
      },
    ]);

    expect(recents()).toEqual([
      path.resolve("/Users/sam/tax.pdf"),
      path.resolve(
        "/Users/sam/Documents/Instrument/Chats/Dishwashers/notes.md",
      ),
    ]);
    expect(done).toEqual([
      `wrote 1 recent file(s) where they went in ${path.join(browserDir, "history.db")}`,
    ]);
  });

  it("says nothing on the run after, and makes no history where there is none", () => {
    expect(
      rewriteRecentFiles(browserDir, [
        { from: path.resolve("/data/workspace"), to: path.resolve("/now") },
      ]),
    ).toEqual([]);
    expect(fs.existsSync(path.join(browserDir, "history.db"))).toBe(false);

    openFiles(path.resolve("/data/workspace/report.pdf"));
    rewriteRecentFiles(browserDir, [
      { from: path.resolve("/data/workspace"), to: path.resolve("/now") },
    ]);

    expect(
      rewriteRecentFiles(browserDir, [
        { from: path.resolve("/data/workspace"), to: path.resolve("/now") },
      ]),
    ).toEqual([]);
    expect(recents()).toEqual([path.resolve("/now/report.pdf")]);
  });
});
