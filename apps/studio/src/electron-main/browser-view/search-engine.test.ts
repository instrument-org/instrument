import { describe, expect, it, vi } from "vitest";

import { contactGoogle, suggestionsOf, suggestSearches } from "./search-engine";

/** Google's answer for "githu" to desktop Chrome's client, as recorded on 2026-12-04. */
const GOOGLE_GITHU = [
  "githu",
  [
    "github",
    "https://github.com/",
    "github login",
    "github desktop",
    "github copilot",
    "github status",
    "github pages",
    "github cli",
  ],
  ["", "How people build software · GitHub", "", "", "", "", "", ""],
  [],
  {
    "google:suggestsubtypes": [
      [512, 433, 131],
      null,
      [512, 433],
      [512, 433],
      [512, 433],
      [512, 433],
      [512, 433],
      [512, 433],
    ],
    "google:suggesttype": [
      "QUERY",
      "NAVIGATION",
      "QUERY",
      "QUERY",
      "QUERY",
      "QUERY",
      "QUERY",
      "QUERY",
    ],
    "google:suggestrelevance": [1250, 1150, 601, 600, 553, 552, 551, 550],
    "google:clientdata": { tlw: false, bpc: false },
    "google:verbatimrelevance": 851,
  },
];

function answering(body: unknown, init?: ResponseInit) {
  return { fetch: vi.fn(() => Promise.resolve(Response.json(body, init))) };
}

describe("suggestSearches", () => {
  it("asks without cookies and reads the engine's answer", async () => {
    const session = answering(["egg", ["eggs benedict", "egg salad"], [], {}]);
    const suggestions = await suggestSearches(session, {
      engine: "google",
      locale: "en-US",
      query: "egg",
    });
    expect(suggestions).toEqual({
      searches: ["eggs benedict", "egg salad"],
      sites: [],
    });
    expect(session.fetch).toHaveBeenCalledWith(
      "https://www.google.com/complete/search?client=chrome-omni&hl=en-US&oe=utf-8&q=egg",
      expect.objectContaining({ credentials: "omit" }),
    );
  });

  it.each([
    ["duckduckgo", "https://duckduckgo.com/ac/?kl=us-en&q=egg&type=list"],
    ["bing", "https://api.bing.com/osjson.aspx?query=egg&language=en-US"],
    ["brave", "https://search.brave.com/api/suggest?q=egg"],
    ["kagi", "https://kagisuggest.com/api/autosuggest?q=egg"],
  ] as const)("asks %s at its own address", async (engine, url) => {
    const session = answering(["egg", ["eggs"]]);
    await suggestSearches(session, { engine, locale: "en-US", query: "egg" });
    expect(session.fetch).toHaveBeenCalledWith(url, expect.anything());
  });

  it("asks about nothing longer than a search", async () => {
    const session = answering(["egg", ["eggs"]]);
    const ask = (query: string) =>
      suggestSearches(session, { engine: "google", locale: "en-US", query });
    await ask("e".repeat(101));
    expect(session.fetch).not.toHaveBeenCalled();
    await ask("e".repeat(100));
    expect(session.fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["a refusal", answering("no", { status: 429 })],
    ["an answer in another shape", answering({ suggestions: ["eggs"] })],
    ["no network", { fetch: vi.fn(() => Promise.reject(new Error("off"))) }],
  ])("suggests nothing on %s", async (_case, session) => {
    await expect(
      suggestSearches(session, {
        engine: "google",
        locale: "en-US",
        query: "egg",
      }),
    ).resolves.toEqual({ searches: [], sites: [] });
  });
});

describe("suggestionsOf", () => {
  it("reads the sites Google names out of its searches", () => {
    expect(suggestionsOf(GOOGLE_GITHU)).toMatchInlineSnapshot(`
      {
        "searches": [
          "github",
          "github login",
          "github desktop",
          "github copilot",
          "github status",
          "github pages",
          "github cli",
        ],
        "sites": [
          {
            "title": "How people build software · GitHub",
            "url": "https://github.com/",
          },
        ],
      }
    `);
  });

  it("reads another engine's list as searches alone", () => {
    expect(suggestionsOf(["githu", ["github", "https://github.com/"]])).toEqual(
      { searches: ["github", "https://github.com/"], sites: [] },
    );
  });

  it("takes no site without a web address", () => {
    expect(
      suggestionsOf([
        "x",
        ["javascript:alert(1)", "x"],
        ["Bad", ""],
        [],
        { "google:suggesttype": ["NAVIGATION", "QUERY"] },
      ]),
    ).toEqual({ searches: ["x"], sites: [] });
  });
});

describe("contactGoogle", () => {
  it("settles with no network", async () => {
    const session = { fetch: vi.fn(() => Promise.reject(new Error("off"))) };
    await expect(contactGoogle(session)).resolves.toBeUndefined();
  });
});
