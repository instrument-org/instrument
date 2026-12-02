import { describe, expect, it } from "vitest";

import { isSiteOf } from "./apps-by-slug";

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
