import { describe, expect, it } from "vitest";

import { AppsBySlug, findApp, isSiteOf } from "./apps-by-slug";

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
