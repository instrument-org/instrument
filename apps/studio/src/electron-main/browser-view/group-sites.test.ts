import { describe, expect, it } from "vitest";

import {
  groupSites,
  indexedDbOrigin,
  keepsAnythingFor,
  localStorageOrigin,
  usedByUser,
} from "./group-sites";

const at = (hour: number) => Date.UTC(2026, 10, 27, hour);

describe("groupSites", () => {
  it("groups cookies, visits, site data and apps by registrable domain, last used by the user's visits alone", () => {
    expect(
      groupSites({
        apps: [
          { slug: "tasky", url: "https://mcp.tasky.example/mcp" },
          { slug: "tasky-api", url: "https://api.tasky.example/v1" },
          // On no site the browser has anything for.
          { slug: "elsewhere", url: "https://api.elsewhere.example" },
        ],
        cookies: [
          { count: 3, host: ".tasky.example" },
          { count: 2, host: "app.tasky.example" },
          { count: 4, host: ".ads.example" },
          { count: 1, host: "localhost" },
          { count: 1, host: "." },
        ],
        siteData: [
          { kind: "Local Storage", origin: "https://app.tasky.example" },
          { kind: "IndexedDB", origin: "https://app.tasky.example" },
          { kind: "Local Storage", origin: "https://notes.someone.github.io" },
        ],
        visits: [
          {
            actor: "user",
            appHomeOnly: false,
            at: at(10),
            count: 10,
            url: "https://app.tasky.example/today",
          },
          {
            actor: "agent",
            appHomeOnly: false,
            at: at(14),
            count: 2,
            url: "https://tasky.example/",
          },
          {
            actor: "agent",
            appHomeOnly: false,
            at: at(15),
            count: 1,
            url: "https://research.example/paper",
          },
          {
            actor: "user",
            appHomeOnly: false,
            at: at(7),
            count: 1,
            url: "https://news.shop.co.uk/a",
          },
          {
            actor: "user",
            appHomeOnly: false,
            at: at(13),
            count: 1,
            url: "file:///Users/me/a.html",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        {
          "cookies": 5,
          "hosts": [
            "app.tasky.example",
            "tasky.example",
          ],
          "setUpAs": [
            "tasky",
            "tasky-api",
          ],
          "site": "tasky.example",
          "siteData": [
            "IndexedDB",
            "Local Storage",
          ],
          "usedAt": 1795773600000,
          "visits": {
            "agent": 2,
            "user": 10,
          },
        },
        {
          "cookies": 4,
          "hosts": [],
          "setUpAs": [],
          "site": "ads.example",
          "siteData": [],
          "visits": {
            "agent": 0,
            "user": 0,
          },
        },
        {
          "cookies": 1,
          "hosts": [],
          "setUpAs": [],
          "site": "localhost",
          "siteData": [],
          "visits": {
            "agent": 0,
            "user": 0,
          },
        },
        {
          "cookies": 0,
          "hosts": [
            "research.example",
          ],
          "setUpAs": [],
          "site": "research.example",
          "siteData": [],
          "visits": {
            "agent": 1,
            "user": 0,
          },
        },
        {
          "cookies": 0,
          "hosts": [
            "news.shop.co.uk",
          ],
          "setUpAs": [],
          "site": "shop.co.uk",
          "siteData": [],
          "usedAt": 1795762800000,
          "visits": {
            "agent": 0,
            "user": 1,
          },
        },
        {
          "cookies": 0,
          "hosts": [
            "notes.someone.github.io",
          ],
          "setUpAs": [],
          "site": "someone.github.io",
          "siteData": [
            "Local Storage",
          ],
          "visits": {
            "agent": 0,
            "user": 0,
          },
        },
      ]
    `);
  });
});

describe("usedByUser", () => {
  it("takes the user's pages, leaving out agents' and ones opened only from their app", () => {
    expect(
      usedByUser({
        visits: [
          {
            actor: "user",
            appHomeOnly: false,
            at: at(10),
            count: 1,
            url: "https://app.tasky.example/today",
          },
          {
            actor: "agent",
            appHomeOnly: false,
            at: at(11),
            count: 3,
            url: "https://research.example/paper",
          },
          {
            actor: "user",
            appHomeOnly: true,
            at: at(12),
            count: 1,
            url: "https://video.example/app/",
          },
        ],
      }),
    ).toEqual([{ address: "https://app.tasky.example/today", at: at(10) }]);
  });
});

describe("indexedDbOrigin", () => {
  it.each([
    ["https_www.example.com_0.indexeddb.leveldb", "https://www.example.com"],
    ["https_www.example.com_0.indexeddb.blob", "https://www.example.com"],
    ["http_localhost_8123.indexeddb.leveldb", "http://localhost:8123"],
    ["chrome-extension_abc_0.indexeddb.leveldb", undefined],
    [".DS_Store", undefined],
  ])("reads %s as %s", (folder, origin) => {
    expect(indexedDbOrigin(folder)).toBe(origin);
  });
});

describe("localStorageOrigin", () => {
  it.each([
    ["META:https://www.example.com", "https://www.example.com"],
    ["META:http://localhost:3000", "http://localhost:3000"],
    // A frame's, kept under another site's page.
    ["META:https://embed.example/^0https://news.example", undefined],
    ["META:chrome-extension://abc", undefined],
  ])("reads %s as %s", (key, origin) => {
    expect(localStorageOrigin(key)).toBe(origin);
  });
});

describe("keepsAnythingFor", () => {
  const nothing = { cookies: [], siteData: [], visits: [] };
  const GMAIL = ["https://mail.google.com", "https://google.com"];

  it.each([
    [
      "a cookie set for the site's domain",
      { ...nothing, cookies: [{ count: 1, host: ".google.com" }] },
    ],
    [
      "site data on another host of the site",
      {
        ...nothing,
        siteData: [
          {
            kind: "Local Storage" as const,
            origin: "https://calendar.google.com",
          },
        ],
      },
    ],
    [
      "a visit to the site",
      {
        ...nothing,
        visits: [
          {
            actor: "agent" as const,
            appHomeOnly: false,
            at: at(9),
            count: 1,
            url: "https://www.google.com/",
          },
        ],
      },
    ],
  ])("counts %s", (_, reads) => {
    expect(keepsAnythingFor(reads, GMAIL)).toBe(true);
  });

  it("finds nothing where only other sites keep data", () => {
    expect(
      keepsAnythingFor(
        {
          cookies: [{ count: 4, host: ".googleadservices.com" }],
          siteData: [{ kind: "IndexedDB", origin: "https://mail.example.com" }],
          visits: [],
        },
        GMAIL,
      ),
    ).toBe(false);
  });

  it("rules nothing out for addresses that name no site", () => {
    expect(keepsAnythingFor(nothing, ["not an address"])).toBe(true);
  });
});
