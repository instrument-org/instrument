import { describe, expect, it } from "vitest";

import { isOnSite } from "./app-visits";

describe("isOnSite", () => {
  it.each([
    [
      "the site's own host",
      "https://linear.app/instrument/issue/INS-409",
      true,
    ],
    ["a host under the site", "https://app.asana.com/0/inbox", true],
    ["www in front of either", "https://www.notion.so/acme/Use-Cases", true],
    ["a host that only ends the same", "https://notlinear.app/x", false],
    ["another site", "https://mail.google.com/mail/u/0/", false],
    ["words that are not an address", "linear issues", false],
  ])("reads %s", (_case, url, expected) => {
    const site = url.includes("asana")
      ? "https://asana.com"
      : url.includes("notion")
        ? "https://www.notion.so"
        : "https://linear.app";
    expect(isOnSite(url, site)).toBe(expected);
  });
});
