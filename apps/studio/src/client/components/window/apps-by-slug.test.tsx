import { describe, expect, it } from "vitest";

import {
  accountWords,
  appNamed,
  appOfHost,
  AppsBySlug,
  findApp,
  isSiteOf,
  namesService,
} from "./apps-by-slug";

const gmail = {
  home: "https://mail.google.com",
  name: "Gmail",
  site: "https://google.com",
};
const calendar = {
  home: "https://calendar.google.com",
  name: "Google Calendar",
  site: "https://calendar.google.com",
};

describe("isSiteOf", () => {
  it.each([
    ["mail.google.com", gmail, true],
    ["calendar.google.com", calendar, true],
    ["docs.google.com", calendar, false],
    ["zendesk.com", gmail, false],
    ["mail.google.com", { ...gmail, local: true }, false],
    ["mail.google.com", undefined, false],
  ])("%s for %o is %s", (host, app, expected) => {
    expect(isSiteOf(host, app)).toBe(expected);
  });
});

describe("appNamed", () => {
  const apps = new AppsBySlug([
    ["slack", { name: "Slack", site: "https://slack.com" }],
    ["square", { name: "Square", site: "https://squareup.com" }],
    ["x", { aliases: ["Twitter"], name: "X", site: "https://x.com" }],
  ]);

  it.each([
    ["slack", "Slack"],
    ["Slack (Harbor Makers Guild)", "Slack"],
    ["Slack, #general", "Slack"],
    ["twitter", "X"],
    // Another thing's name that starts with an app's, and no name at all.
    ["Square Enix", undefined],
    ["support reply", undefined],
  ])("%s is %s", (words, name) => {
    expect(appNamed(words, apps)?.name).toBe(name);
  });
});

describe("appOfHost", () => {
  it("takes the app whose own site a host is over one with its web app there", () => {
    const apps = new AppsBySlug([
      [
        "google-sheets",
        {
          home: "https://docs.google.com/spreadsheets/",
          name: "Google Sheets",
          site: "sheets.google.com",
        },
      ],
      ["google-docs", { name: "Google Docs", site: "docs.google.com" }],
      ["gmail", gmail],
    ]);
    expect(appOfHost("docs.google.com", apps)?.slug).toBe("google-docs");
    // The web app's host still counts over a domain it is under.
    expect(
      appOfHost(
        "docs.google.com",
        new AppsBySlug([...apps].filter(([slug]) => slug !== "google-docs")),
      )?.slug,
    ).toBe("google-sheets");
  });
});

describe("one of an app's connections by its name", () => {
  const api = { name: "Asana", slug: "asana.api", type: "api", ways: [] };
  const asana = { name: "Asana", slug: "asana", type: "mcp", ways: [api] };
  // Only what finding an app reads is here.
  const list = {
    apps: [asana],
    commandLines: [],
  } as unknown as Parameters<typeof findApp>[0];

  it.each([
    ["asana", asana],
    ["asana.tools", asana],
    ["asana.api", api],
    ["asana.team", undefined],
    ["linear.api", undefined],
  ])("%s", (slug, expected) => {
    expect(findApp(list, slug)).toBe(expected);
  });

  it("is drawn as the app, whether or not it is still there", () => {
    const drawn = { name: "Asana", site: "https://asana.com" };
    const apps = new AppsBySlug([["asana", drawn]]);
    expect(apps.get("asana.api")).toBe(drawn);
    expect(apps.has("asana.api")).toBe(true);
    expect(apps.get("linear.api")).toBeUndefined();
  });
});

describe("an account's words and mark", () => {
  const plain = { color: "#007fc3", isChosen: false };
  const app = (slug: string, account: string | undefined, look: object) => ({
    ...(account !== undefined && { account }),
    look: { ...plain, ...look },
    name: "Gmail",
    service: "gmail",
    slug,
    type: "web" as const,
  });
  const second = app("gmail-2", "sam@northwind.example", {});
  const words = (...[of, others]: [ReturnType<typeof app>, object[]]) => {
    const { face, title } = accountWords(of, [of, ...others] as (typeof of)[]);
    return { mark: face?.label, title };
  };

  it("leaves an app with one account as it is until the person names or marks it", () => {
    const mail = "sam@harbordesk.example";
    expect(words(app("gmail", mail, {}), [])).toEqual({
      mark: undefined,
      title: "Gmail",
    });
    expect(words(app("gmail", mail, { name: "Work" }), [])).toEqual({
      mark: undefined,
      title: "Gmail · Work",
    });
    expect(
      words(app("gmail", mail, { emoji: "🏡", isChosen: true }), []),
    ).toEqual({ mark: mail, title: "Gmail" });
  });

  it("tells several apart, but for the mark of one whose mark was taken off", () => {
    const mail = "sam@harbordesk.example";
    expect(words(app("gmail", mail, { name: "Work" }), [second])).toEqual({
      mark: "Work",
      title: "Gmail · Work",
    });
    expect(words(app("gmail", mail, { isChosen: true }), [second])).toEqual({
      mark: undefined,
      title: `Gmail · ${mail}`,
    });
  });

  it("says one of several is unnamed, without a mark, until its account is known", () => {
    expect(words(app("gmail-3", undefined, {}), [second])).toEqual({
      mark: undefined,
      title: "Gmail · Unnamed account",
    });
  });

  it("reads the service's plain name as all of several accounts, and as the one there is", () => {
    const several = { name: "Gmail", service: "gmail", shared: true };
    const drawn = { ...several, site: undefined };
    expect(namesService("Gmail", "gmail", drawn)).toBe(true);
    expect(namesService("Gmail · Work", "gmail", drawn)).toBe(false);
    expect(namesService("Gmail", "gmail-2", drawn)).toBe(false);
    expect(namesService("Gmail", "gmail", { ...drawn, shared: false })).toBe(
      false,
    );
  });
});
