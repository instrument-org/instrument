import { describe, expect, it } from "vitest";

import { OUTSIDE_LINKS_LABELS } from "@/shared/outside-links-list";

import { joinTabGroups, splitTabGroups } from "./tab-members";

const member = (own: Record<string, unknown>) =>
  new Map<string, unknown>([
    [
      "group_a",
      {
        focused: 0,
        sides: [{ tabs: [{ href: "/files", id: "a", kind: "screen" }] }],
        ...own,
      },
    ],
  ]);

describe("a tab group's name as it is kept", () => {
  it("comes back as it was written", () => {
    const joined = joinTabGroups(member({ name: "Side panel" }));
    expect(joined.groups).toEqual({ group_a: { name: "Side panel" } });
    expect(splitTabGroups(joined).get("group_a")).toMatchObject({
      name: "Side panel",
    });
  });

  it("reads a name an earlier build kept from a link, and writes it as a link's name", () => {
    const joined = joinTabGroups(member({ linkGroup: "Side panel" }));
    expect(joined.groups).toEqual({
      group_a: { name: "Side panel", namedByLink: true },
    });
    expect(splitTabGroups(joined).get("group_a")).not.toHaveProperty(
      "linkGroup",
    );
  });

  it("keeps whether a link gave the name", () => {
    const joined = joinTabGroups(
      member({ name: "Side panel", namedByLink: true }),
    );
    expect(joined.groups).toEqual({
      group_a: { name: "Side panel", namedByLink: true },
    });
    expect(splitTabGroups(joined).get("group_a")).toMatchObject({
      namedByLink: true,
    });
  });
});

describe("the group links from outside open in, as it is kept", () => {
  it("comes back as that group, under the name this build has for it", () => {
    const joined = joinTabGroups(
      member({ forOutsideLinks: true, name: "An earlier name" }),
    );
    expect(joined.groups).toEqual({
      group_a: { forOutsideLinks: true, name: OUTSIDE_LINKS_LABELS.group },
    });
    expect(splitTabGroups(joined).get("group_a")).toMatchObject({
      forOutsideLinks: true,
    });
  });
});

describe("a tab's visit id as it is kept", () => {
  it("comes back as it was written, through the kept file's JSON", () => {
    const tabs = {
      activeByGroup: { group_a: "page" },
      tabs: [
        {
          group: "group_a",
          href: "/files?file=%2Freport.html",
          id: "page",
          kind: "screen" as const,
          visitId: "file",
        },
      ],
    };
    const written = JSON.parse(
      JSON.stringify(Object.fromEntries(splitTabGroups(tabs))),
    ) as Record<string, unknown>;
    expect(joinTabGroups(new Map(Object.entries(written))).tabs).toMatchObject([
      { group: "group_a", id: "page", visitId: "file" },
    ]);
  });
});

describe("a page drawn inside a surface as it is kept", () => {
  /** A page's member as an earlier build kept it: a group of that one page, named for the surface. */
  const earlier = (key: string) =>
    new Map<string, unknown>([
      [
        key,
        {
          focused: 0,
          sides: [{ tabs: [{ id: "p", kind: "page", openedAt: 1 }], up: "p" }],
        },
      ],
    ]);

  it.each([
    ["a file tab's page", "page:tab_file", { tab: "tab_file" }],
    ["Quick Look's page", "page:quick-look", { surface: "quick-look" }],
    [
      "a folder preview's page",
      "page:preview-tab_f",
      { surface: "preview-tab_f" },
    ],
  ])(
    "reads %s an earlier build kept as a group, in no group",
    (_case, key, drawnIn) => {
      const joined = joinTabGroups(earlier(key));
      expect(joined.tabs).toEqual([
        { drawnIn, id: "p", kind: "page", openedAt: 1 },
      ]);
      expect(joined.activeByGroup).toEqual({});
    },
  );

  // An earlier build reads the member as the group it kept, and this one
  // reads where the page is drawn from the page itself.
  it("is kept under the member an earlier build reads, and comes back as it was", () => {
    const split = splitTabGroups({
      activeByGroup: {},
      tabs: [
        { drawnIn: { tab: "tab_file" }, id: "p", kind: "page", openedAt: 1 },
      ],
    });
    expect([...split]).toEqual([
      [
        "page:tab_file",
        {
          focused: 0,
          sides: [
            {
              tabs: [
                {
                  drawnIn: { tab: "tab_file" },
                  id: "p",
                  kind: "page",
                  openedAt: 1,
                },
              ],
              up: "p",
            },
          ],
        },
      ],
    ]);
    expect(joinTabGroups(new Map(split)).tabs).toEqual([
      { drawnIn: { tab: "tab_file" }, id: "p", kind: "page", openedAt: 1 },
    ]);
  });
});
