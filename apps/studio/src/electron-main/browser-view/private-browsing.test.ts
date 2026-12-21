import { describe, expect, it } from "vitest";

import { isThirdPartyRequest, withoutHeader } from "./private-browsing";

describe("isThirdPartyRequest", () => {
  it.each([
    [
      "a page's own navigation to another site",
      "mainFrame",
      "https://b.example/",
      "a.example",
      false,
    ],
    [
      "a request to another host of the page's site",
      "xhr",
      "https://api.a.example/x",
      "a.example",
      false,
    ],
    [
      "a request to another site",
      "image",
      "https://tracker.example/p.gif",
      "a.example",
      true,
    ],
    [
      "a request no page is known for",
      "xhr",
      "https://b.example/",
      undefined,
      false,
    ],
  ] as const)("%s", (_case, resourceType, url, pageSite, expected) => {
    expect(isThirdPartyRequest({ pageSite, resourceType, url })).toBe(expected);
  });
});

describe("withoutHeader", () => {
  it("drops the header however its name is cased, and keeps the rest", () => {
    expect(
      withoutHeader(
        { Accept: "*/*", cookie: "a=1", "set-COOKIE": "b" },
        "Cookie",
      ),
    ).toEqual({ Accept: "*/*", "set-COOKIE": "b" });
  });
});
