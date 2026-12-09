import { describe, expect, it } from "vitest";

import { identityExceptions, identityForUrl } from "./identity-exceptions";

describe("identityForUrl", () => {
  it.each([
    [
      "https://accounts.google.com/v3/signin/identifier?hl=en",
      "product-branded",
    ],
    // The scope is the origin: another scheme, another host on the same
    // site, and a host that only ends the same way are all outside it.
    ["http://accounts.google.com/", "chrome"],
    ["https://mail.google.com/", "chrome"],
    ["https://myaccounts.google.com/", "chrome"],
    ["not a url", "chrome"],
  ])("gives %s the %s identity", (url, identity) => {
    expect(identityForUrl(url)).toBe(identity);
  });
});

describe("identityExceptions", () => {
  // An entry no one can justify or retire is the list going stale, so each
  // says why it is there, where that was measured, and when it can go.
  it.each(identityExceptions)(
    "gives $origin a reason, evidence and a removal condition",
    (entry) => {
      expect(entry.reason.trim()).not.toBe("");
      expect(entry.evidence.trim()).not.toBe("");
      expect(entry.removeWhen.trim()).not.toBe("");
    },
  );

  it.each(identityExceptions)(
    "scopes $origin to one https origin",
    ({ origin }) => {
      expect(URL.parse(origin)?.origin).toBe(origin);
      expect(origin.startsWith("https://")).toBe(true);
    },
  );
});
