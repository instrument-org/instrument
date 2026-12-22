import { describe, expect, it } from "vitest";

import { type AppCatalogEntry } from "./catalog";
import {
  catalogEntriesFromBrowser,
  catalogEntryOfferedAt,
} from "./from-browser";

/** A directory entry with only what matching reads set. */
function entry(
  slug: string,
  domain: string,
  {
    formats = ["mcp"],
    home,
    interfaces = formats.map((format) => ({ format, name: slug })),
    tier = "listed",
  }: {
    formats?: string[];
    home?: string;
    interfaces?: AppCatalogEntry["interfaces"];
    tier?: AppCatalogEntry["tier"];
  } = {},
): AppCatalogEntry {
  return {
    authMethods: [],
    category: "tasks",
    description: "",
    domain,
    ...(home === undefined ? {} : { home }),
    interfaces,
    name: slug,
    slug,
    tagline: "",
    tier,
  };
}

/**
 * A made-up directory: one vendor whose services share a site (four on
 * `search.example`, three of them at one host), a service alone on its
 * domain with its web app on a subdomain, a store with a cloud service
 * below it, and the maker's Mac-only apps.
 */
const DIRECTORY = [
  entry("search-mail", "searchmail.example", {
    home: "https://mail.search.example",
  }),
  entry("search-docs", "docs.search.example", {
    home: "https://docs.search.example/document/",
  }),
  entry("search-sheets", "sheets.search.example", {
    home: "https://docs.search.example/spreadsheets/",
  }),
  entry("search-calendar", "calendar.search.example"),
  entry("tasky", "tasky.example", { home: "https://app.tasky.example" }),
  entry("shop", "shop.example"),
  entry("shop-cloud", "cloud.shop.example", {
    home: "https://docs.cloud.shop.example",
    tier: "hidden",
  }),
  entry("shop-cloud-console", "console.shop.example"),
  entry("fruit-notes", "fruit.example", { formats: ["mac-app"] }),
  entry("fruit-mail", "fruit.example", { formats: ["mac-app"] }),
];

const match = (...addresses: string[]) =>
  catalogEntriesFromBrowser(
    addresses.map((address) => ({ address })),
    { catalog: DIRECTORY },
  ).map(({ slug }) => slug);

describe("catalogEntriesFromBrowser", () => {
  it.each([
    ["the vendor's own front page", "https://www.search.example/", []],
    ["the vendor's sign-in page", "https://accounts.search.example/", []],
    [
      "a service's web app",
      "https://mail.search.example/u/1/",
      ["search-mail"],
    ],
    [
      "a page of one of three services at one host, by its path",
      "https://docs.search.example/spreadsheets/d/1/edit",
      ["search-sheets"],
    ],
    [
      "an origin three services share a host on",
      "https://docs.search.example",
      [],
    ],
    [
      "a service by its own domain",
      "https://calendar.search.example/",
      ["search-calendar"],
    ],
    ["a single service's domain", "https://tasky.example/pricing", ["tasky"]],
    ["a subdomain of its domain", "https://www.tasky.example/", ["tasky"]],
    [
      "a subdomain of its web app",
      "https://eu.app.tasky.example/projects",
      ["tasky"],
    ],
    [
      "the store, not the services below it",
      "https://www.shop.example/",
      ["shop"],
    ],
    [
      "the nearest of two services above a host",
      "https://eu.console.shop.example/",
      ["shop-cloud-console"],
    ],
    [
      "a hidden entry's host as the site above it",
      "https://docs.cloud.shop.example/",
      ["shop"],
    ],
    ["no Mac app by its maker's site", "https://www.fruit.example/", []],
    ["nothing on another site", "https://tasky.example.org/", []],
    ["nothing for words that are not an address", "tasky.example", []],
  ])("finds %s", (_, address, slugs) => {
    expect(match(address)).toEqual(slugs);
  });

  it("names each service once, most recently used first, by the host used last", () => {
    expect(
      catalogEntriesFromBrowser(
        [
          { address: "https://www.tasky.example/", at: 1 },
          { address: "https://mail.search.example/", at: 2 },
          { address: "https://app.tasky.example/today", at: 3 },
          // Site data says no when.
          { address: "https://calendar.search.example" },
        ],
        { catalog: DIRECTORY },
      ),
    ).toEqual([
      { host: "app.tasky.example", slug: "tasky" },
      { host: "mail.search.example", slug: "search-mail" },
      { host: "calendar.search.example", slug: "search-calendar" },
    ]);
  });

  it("names a service only once it was used on enough different days, across its pages", () => {
    const day = (date: number, hour = 9) =>
      new Date(2026, 11, date, hour).getTime();
    expect(
      catalogEntriesFromBrowser(
        [
          // Tasky on three days, over two of its hosts.
          { address: "https://www.tasky.example/", at: day(1) },
          { address: "https://app.tasky.example/today", at: day(3) },
          { address: "https://app.tasky.example/today", at: day(5) },
          // Mail many times on two days.
          { address: "https://mail.search.example/", at: day(2) },
          { address: "https://mail.search.example/", at: day(4, 9) },
          { address: "https://mail.search.example/", at: day(4, 18) },
        ],
        { catalog: DIRECTORY, minDays: 3 },
      ),
    ).toEqual([{ host: "app.tasky.example", slug: "tasky" }]);
  });

  it("names no password manager by its site, since it is used as its extension", () => {
    expect(
      catalogEntriesFromBrowser([
        { address: "https://my.1password.com/home", at: 1 },
        { address: "https://www.bitwarden.com/", at: 2 },
      ]),
    ).toEqual([]);
  });
});

/** A hosted server signed in to, or with `auth`, wanting that instead. */
function mcp(endpoint: string, auth?: string) {
  return {
    ...(auth === undefined ? {} : { auth }),
    endpoint,
    format: "mcp",
    name: "MCP",
  };
}

/**
 * A made-up directory of the ways in: services signed in to (one with its
 * web app on a host of its own, one whose web app is a path of its
 * marketing site, one at its bare domain), one open to all, an API
 * Instrument's own client signs in to, and those the banner never offers.
 */
const WAYS_IN = [
  entry("chatter", "chatter.example", {
    home: "https://app.chatter.example",
    interfaces: [mcp("https://mcp.chatter.example/mcp")],
  }),
  entry("boards", "boards.example", {
    home: "https://boards.example/app",
    interfaces: [mcp("https://mcp.boards.example/mcp")],
  }),
  entry("tickets", "tickets.example", {
    interfaces: [mcp("https://mcp.tickets.example/mcp")],
  }),
  entry("weather", "weather.example", {
    home: "https://www.weather.example",
    interfaces: [mcp("https://mcp.weather.example/mcp", "none")],
  }),
  {
    ...entry("mailbox", "mailbox.example", {
      home: "https://mail.mailbox.example",
      interfaces: [
        {
          auth: "oauth-client",
          authorizationEndpoint: "https://accounts.mailbox.example/auth",
          clientId: "client",
          endpoint: "https://api.mailbox.example/v1",
          format: "openapi",
          name: "API",
          tokenExchange: "api" as const,
        },
      ],
    }),
    apiGuide: { conventions: "", endpoints: "", test: "/me" },
  },
  entry("keyed", "keyed.example", {
    home: "https://app.keyed.example",
    interfaces: [
      {
        ...mcp("https://mcp.keyed.example/mcp", "api_key"),
        keyPage: "https://app.keyed.example/keys",
      },
    ],
  }),
  entry("website", "website.example", {
    home: "https://app.website.example",
    interfaces: [],
  }),
  entry("runs-here", "runs-here.example", {
    home: "https://app.runs-here.example",
    interfaces: [
      { format: "mcp-local", name: "Local", package: "runs-here-mcp" },
    ],
  }),
  entry("unlisted", "unlisted.example", {
    interfaces: [mcp("https://mcp.unlisted.example/mcp")],
    tier: "hidden",
  }),
  {
    ...entry("editor", "editor.example", { interfaces: [] }),
    addresses: ["https://*.editor-host.example", "http://editor.local:8123"],
  },
];

describe("catalogEntryOfferedAt", () => {
  it.each([
    [
      "a web app on a host of its own",
      "https://app.chatter.example/a/inbox",
      "chatter",
    ],
    ["its marketing site", "https://chatter.example/pricing", "chatter"],
    ["its marketing site's www", "https://www.chatter.example/", "chatter"],
    [
      "a host below its web app's",
      "https://eu.app.chatter.example/",
      "chatter",
    ],
    [
      "a web app that is a path of its site",
      "https://boards.example/app/b/1",
      "boards",
    ],
    ["the rest of that site", "https://boards.example/pricing", "boards"],
    [
      "a service at its bare domain",
      "https://tickets.example/acme/1",
      "tickets",
    ],
    ["its domain's www", "https://www.tickets.example/", "tickets"],
    [
      "not a host that only ends the same",
      "https://mytickets.example/",
      undefined,
    ],
    ["a server open to all", "https://www.weather.example/today", "weather"],
    [
      "an API its own client signs in to",
      "https://mail.mailbox.example/inbox",
      "mailbox",
    ],
    [
      "a known address under a person's own name",
      "https://acme.editor-host.example/desk",
      "editor",
    ],
    ["a known local address", "http://editor.local:8123/lovelace", "editor"],
    ["not another port of it", "http://editor.local:5000/", undefined],
    [
      "not a known address over plain http",
      "http://acme.editor-host.example/",
      undefined,
    ],
    ["not the host above it", "https://editor-host.example/", undefined],
    [
      "not a host two labels below",
      "https://a.b.editor-host.example/",
      undefined,
    ],
    [
      "not a host that only ends the same as it",
      "https://acme.other-editor-host.example/",
      undefined,
    ],
    ["no service opened with a key", "https://app.keyed.example/", undefined],
    [
      "a service worked on its own site",
      "https://app.website.example/",
      "website",
    ],
    ["no server that runs here", "https://app.runs-here.example/", undefined],
    ["no hidden entry", "https://unlisted.example/", undefined],
    [
      "nothing on a page that is not on the web",
      "file:///app.chatter.example",
      undefined,
    ],
    [
      "nothing for words that are not an address",
      "app.chatter.example",
      undefined,
    ],
  ])("offers %s", (_, address, slug) => {
    expect(catalogEntryOfferedAt(address, WAYS_IN)?.slug).toBe(slug);
  });

  it.each([
    ["https://app.intercom.com/a/inbox", "intercom"],
    ["https://www.intercom.com/", "intercom"],
    ["https://www.notion.com/", "notion"],
    ["https://www.tella.com/", "tella"],
    ["https://linear.app/acme/issue/ENG-1", "linear"],
    ["https://acme.sanity.studio/structure", "sanity"],
    // Worked on their sites until their sign-in clients are approved.
    ["https://mail.google.com/mail/u/0/", "gmail"],
    ["https://calendar.google.com/calendar/u/0/r", "google-calendar"],
    ["https://voice.google.com/u/0/messages", "google-voice"],
    ["https://www.tiktok.com/tiktokstudio/analytics", "tiktok-studio"],
    ["https://www.tiktok.com/@example", "tiktok"],
    ["https://tiktok.com/@example", "tiktok"],
    ["https://vm.tiktok.com/ZMexample/", "tiktok"],
    ["https://express.adobe.com/", "adobe-express"],
    ["https://www.google.com/maps/place/Example", "google-maps"],
    ["https://www.google.com/search?q=maps", undefined],
    ["https://www.meta.com/orders/", "meta-quest"],
    ["https://ai.meta.com/muse/", undefined],
    [
      "https://search.google.com/search-console/performance",
      "google-search-console",
    ],
    ["https://play.google.com/console/u/1/developers", "google-play-console"],
    ["https://play.google.com/store/apps", undefined],
    ["https://www.figma.com/files", "figma"],
    ["https://app.slack.com/client", "slack"],
    ["https://www.costco.com/OrderStatusCmd", "costco"],
    ["https://www.chase.com/personal/credit-cards", "chase"],
    // A password manager is added as its extension, never on its site.
    ["https://my.1password.com/", undefined],
    ["https://vault.bitwarden.com/", undefined],
    ["https://acme.lightning.force.com/lightning/page/home", "salesforce"],
    ["https://app.datadoghq.eu/monitors", "datadog"],
    ["https://www.zendesk.com/login/", "zendesk"],
    // Any company's help center for its own customers.
    ["https://acme.zendesk.com/hc/en-us", undefined],
  ])("in the shipped directory, offers %s as %s", (address, slug) => {
    expect(catalogEntryOfferedAt(address)?.slug).toBe(slug);
  });
});
