import { expect, it } from "vitest";

import { groupBySite } from "./group-by-site";

it("draws a site once for all its hosts, at its first place in the row", () => {
  expect(
    groupBySite([
      "https://billing.bakery.example.com",
      "https://zendesk.com",
      "https://example.com/menu",
      "https://example.com/hours",
    ]),
  ).toEqual([
    {
      domain: "example.com",
      hosts: ["billing.bakery.example.com", "example.com"],
      url: "https://billing.bakery.example.com",
    },
    {
      domain: "zendesk.com",
      hosts: ["zendesk.com"],
      url: "https://zendesk.com",
    },
  ]);
});

it("keeps two people's sites on one host apart", () => {
  expect(
    groupBySite(["https://ana.github.io", "https://ben.github.io"]),
  ).toHaveLength(2);
});
