import { describe, expect, it } from "vitest";

import { type DirectoryListing, searchDirectory } from "./app-directory";

const row = (
  slug: string,
  name: string,
  more: Partial<DirectoryListing> = {},
): DirectoryListing => ({
  category: "shopping",
  domain: `${slug}.com`,
  name,
  slug,
  tagline: "Orders, returns, and lists.",
  tier: "listed",
  ...more,
});

const entries = [
  row("amazon", "Amazon", { rank: 10 }),
  row("costco", "Costco", { rank: 14 }),
  row("netflix", "Netflix", { category: "entertainment" }),
  row("home-depot", "The Home Depot", { aliases: ["home depot"] }),
  row("etsy", "Etsy"),
  row("context7", "Context7", { tier: "hidden" }),
];

const found = (query: string) =>
  searchDirectory(entries, query).map((entry) => entry.slug);

describe("searchDirectory", () => {
  it.each([
    // One letter left out, one too many, two swapped, one wrong.
    ["cosco", ["costco"]],
    ["netfflix", ["netflix"]],
    ["amzaon", ["amazon"]],
    ["amazin", ["amazon"]],
    // A wrong letter in a later word of the name.
    ["home depit", ["home-depot"]],
  ])("finds a name one wrong letter from %s", (query, slugs) => {
    expect(found(query)).toEqual(slugs);
  });

  it("keeps to the names that have the words when any does", () => {
    // "costc" starts Costco; nothing a letter off rides along.
    expect(found("costc")).toEqual(["costco"]);
  });

  it.each([
    // Too short to tell a slip from another word.
    ["etsi"],
    // Two letters off.
    ["cosko o"],
    // A hidden entry comes back by its name alone.
    ["contxt7"],
  ])("finds nothing for %s", (query) => {
    expect(found(query)).toEqual([]);
  });
});
