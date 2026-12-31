import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeSafariLibrary } from "../../test/helpers/safari-library";
import { withTempDir } from "../../test/helpers/temp-dir";
import { systemBackend } from "./backend";
import { macosRefusalIn } from "./refusal";
import { SAFARI_APP } from "./safari-app";
import { createMacAppServer } from "./server";

const dir = withTempDir("safari-library");
const open: { close: () => unknown }[] = [];
let library = "";

beforeEach(() => {
  library = path.join(dir.path, "Safari");
  open.push(
    writeSafariLibrary(library, [
      {
        at: "2026-09-01T15:00:00Z",
        title: "Sourdough at home",
        url: "https://food.example.com/sourdough",
      },
      { at: "2026-09-02T15:00:00Z", url: "https://food.example.com/sourdough" },
      {
        at: "2026-09-03T15:00:00Z",
        passedOn: true,
        url: "https://short.example.net/x1",
      },
      {
        at: "2026-09-04T15:00:00Z",
        title: "Crêpe pans",
        url: "https://www.shop.example.com/p%C3%A2tisserie",
      },
      {
        at: "2026-09-07T15:00:00Z",
        passedOn: true,
        title: "Sign in",
        url: "https://door.example.net/",
      },
      {
        at: "2026-09-08T15:00:00Z",
        title: "Pans",
        url: "https://notexample.com/",
      },
    ]),
  );
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((each) => each.close()));
});

async function call(tool: string, args: Record<string, unknown> = {}) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(SAFARI_APP, {
    ...systemBackend(undefined),
    safariFolder: library,
    script: () => Promise.reject(new Error("no scripts here")),
  }).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  open.push(client);
  const result = await client.callTool({ arguments: args, name: tool });
  const [content] = result.content as { text: string }[];
  return {
    meta: result._meta,
    refused: result.isError === true,
    structured: result.structuredContent as {
      bookmarks?: {
        added: null | string;
        folder: null | string;
        title: string;
      }[];
      history?: { newest: string; oldest: string };
      pages?: {
        last_visit: string;
        title: null | string;
        url: string;
        visits: number;
      }[];
    },
    text: content?.text ?? "",
  };
}

const atIso = (date: string | undefined) =>
  date === undefined ? undefined : new Date(date).toISOString();

describe("search_history", () => {
  it("has a page once, last visited first, with the title one of its visits had", async () => {
    const { structured } = await call("search_history");
    expect(
      structured.pages?.map(({ last_visit, ...rest }) => ({
        ...rest,
        at: atIso(last_visit),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "at": "2026-09-08T15:00:00.000Z",
          "title": "Pans",
          "url": "https://notexample.com/",
          "visits": 1,
        },
        {
          "at": "2026-09-07T15:00:00.000Z",
          "title": "Sign in",
          "url": "https://door.example.net/",
          "visits": 1,
        },
        {
          "at": "2026-09-04T15:00:00.000Z",
          "title": "Crêpe pans",
          "url": "https://www.shop.example.com/p%C3%A2tisserie",
          "visits": 1,
        },
        {
          "at": "2026-09-02T15:00:00.000Z",
          "title": "Sourdough at home",
          "url": "https://food.example.com/sourdough",
          "visits": 2,
        },
      ]
    `);
    expect(atIso(structured.history?.oldest)).toBe("2026-09-01T15:00:00.000Z");
    expect(atIso(structured.history?.newest)).toBe("2026-09-08T15:00:00.000Z");
  });

  it.each([
    { args: { words: "PATISSERIE crepe" }, found: ["Crêpe pans"] },
    {
      args: { site: "example.com" },
      found: ["Crêpe pans", "Sourdough at home"],
    },
    {
      args: { site: "https://shop.example.com/cart" },
      found: ["Crêpe pans"],
    },
    { args: { from: "2026-09-05" }, found: ["Pans", "Sign in"] },
    { args: { to: "2026-09-04" }, found: ["Crêpe pans", "Sourdough at home"] },
  ])("narrows by $args", async ({ args, found }) => {
    const { structured } = await call("search_history", args);
    expect(structured.pages?.map((page) => page.title)).toEqual(found);
  });

  it("refuses dates that end before they start", async () => {
    const { text } = await call("search_history", {
      from: "2026-09-05",
      to: "2026-09-04",
    });
    expect(text).toContain("to is not after from");
  });

  it("counts only the visits in the dates asked for", async () => {
    const { structured } = await call("search_history", {
      to: "2026-09-01T23:00:00Z",
    });
    expect(structured.pages?.map((page) => page.visits)).toEqual([1]);
  });

  it("takes the codes signing in leaves in an address out, and nothing else", async () => {
    const visited = [
      "https://mail.example.com/callback?state=s-1234567890abcdef&code=ac_9f8e7d6c5b4a3f2e1d&tab=inbox",
      "https://chat.example.com/magic#78b2bb76418f51e45fb7:c29tZW9uZQ",
      "https://wiki.example.com/tea?lang=en#History_and_early_etymology",
      "https://shop.example.com/find?zip_code=37201&q=long+winter+boots+size+11",
    ];
    open.push(
      writeSafariLibrary(
        path.join(dir.path, "codes"),
        visited.map((url) => ({ at: "2026-09-01T15:00:00Z", title: "t", url })),
      ),
    );
    library = path.join(dir.path, "codes");
    const { structured } = await call("search_history");
    expect(structured.pages?.map((page) => page.url).toSorted()).toEqual([
      "https://chat.example.com/magic",
      "https://mail.example.com/callback?tab=inbox",
      visited[3],
      visited[2],
    ]);
  });

  it("says when the dates asked for start before the history does", async () => {
    const { text } = await call("search_history", { from: "2025-01-01" });
    expect(text).toContain("only goes back to 2026-09-01");
    const { text: within } = await call("search_history", {
      from: "2026-09-02",
    });
    expect(within).not.toContain("only goes back to");
  });

  it("says it can't be read where its tables are others", async () => {
    const database = open.splice(0)[0];
    (database as { exec?: (sql: string) => void }).exec?.(
      "ALTER TABLE history_visits RENAME TO visits",
    );
    await database?.close();
    const { meta, refused, text } = await call("search_history");
    expect(refused).toBe(true);
    expect(text).toContain("in a way Instrument can't read yet");
    expect(macosRefusalIn(meta)).toBeUndefined();
  });
});

describe("find_bookmarks", () => {
  it("lists bookmarks and the Reading List in Safari's order, with their folders", async () => {
    const { structured } = await call("find_bookmarks");
    expect(
      structured.bookmarks?.map(({ folder, title }) => `${folder}: ${title}`),
    ).toMatchInlineSnapshot(`
      [
        "Favorites: Tide tables",
        "Favorites / Recipes: Crêpes",
        "Favorites / Recipes / Bread: Rye loaf",
        "Bookmarks Menu: Bus times",
        "null: Harbor cam",
        "Camping: Pine Lake sites",
        "Reading List: Sharpening a chisel",
        "Reading List: Choosing a kayak",
      ]
    `);
  });

  it("has when a bookmark was added, where Safari stored it", async () => {
    const { structured } = await call("find_bookmarks", { in: "bookmarks" });
    expect(
      structured.bookmarks?.flatMap(({ added, title }) =>
        added === null ? [] : [[title, atIso(added)]],
      ),
    ).toEqual([["Harbor cam", "2026-10-01T08:00:00.000Z"]]);
  });

  it("tells what is unread in the Reading List", async () => {
    const { structured } = await call("find_bookmarks", { in: "reading_list" });
    expect(structured.bookmarks).toMatchObject([
      { read: false, title: "Sharpening a chisel" },
      { read: true, title: "Choosing a kayak" },
    ]);
  });

  it.each([
    { args: { words: "crepes FOOD" }, found: ["Crêpes"] },
    { args: { words: "ferry" }, found: ["Harbor cam"] },
    { args: { words: "flat back" }, found: ["Sharpening a chisel"] },
    { args: { folder: "recipes" }, found: ["Crêpes", "Rye loaf"] },
    {
      args: { in: "bookmarks", words: "chisel" },
      found: [],
    },
  ])("narrows by $args", async ({ args, found }) => {
    const { structured } = await call("find_bookmarks", args);
    expect(structured.bookmarks?.map((each) => each.title)).toEqual(found);
  });

  it("says a file it can't make out is unreadable, and names no folder to open", async () => {
    writeFileSync(path.join(library, "Bookmarks.plist"), "<plist/>");
    const { meta, refused, text } = await call("find_bookmarks");
    expect(refused).toBe(true);
    expect(text).toContain("in a way Instrument can't read yet");
    expect(macosRefusalIn(meta)).toBeUndefined();
  });
});

describe.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "a folder macOS keeps closed",
  () => {
    afterEach(() => {
      chmodSync(library, 0o700);
    });

    it.each(["find_bookmarks", "search_history"])(
      "%s names the folder to open",
      async (tool) => {
        chmodSync(library, 0o000);
        const { meta, refused } = await call(tool);
        expect(refused).toBe(true);
        expect(macosRefusalIn(meta)?.folder).toBe(library);
      },
    );
  },
);
