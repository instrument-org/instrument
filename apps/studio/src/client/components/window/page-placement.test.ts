import { describe, expect, it } from "vitest";

import { placePages, type SideFacts } from "./page-placement";

const side = (facts: Partial<SideFacts>): SideFacts => ({
  hasKeyboard: false,
  isActive: true,
  isUp: true,
  page: undefined,
  ...facts,
});

const placed = (sides: Record<string, SideFacts>) => {
  const { ownPages, stage } = placePages(new Map(Object.entries(sides)));
  return { ownPages: Object.fromEntries(ownPages), stage };
};

describe("placePages", () => {
  it("stands the stage in the keyboard side's page, and the other side draws its own", () => {
    expect(
      placed({
        left: side({ hasKeyboard: true, page: "a" }),
        right: side({ page: "b" }),
      }),
    ).toEqual({ ownPages: { right: "b" }, stage: "left" });
  });

  it("keeps the stage in the holder while the keyboard is on a chat beside a page", () => {
    // A launch with the keyboard on the chat (716509ff9): the page side
    // draws its page itself, and no side has the stage.
    expect(
      placed({
        chat: side({ hasKeyboard: true }),
        page: side({ page: "b" }),
      }),
    ).toEqual({ ownPages: { page: "b" }, stage: undefined });
  });

  it("waits with the stage in the holder for a page element not mounted yet", () => {
    expect(placed({ left: side({ hasKeyboard: true }) })).toEqual({
      ownPages: {},
      stage: undefined,
    });
  });

  it("puts nothing in a side whose group is behind, or whose window tab is behind", () => {
    expect(
      placed({
        behind: side({ isActive: false, isUp: false, page: "a" }),
        otherTab: side({ hasKeyboard: true, isActive: false, page: "b" }),
      }),
    ).toEqual({ ownPages: {}, stage: undefined });
  });

  it("gives the stage to one side only", () => {
    expect(
      placed({
        left: side({ hasKeyboard: true, page: "a" }),
        right: side({ hasKeyboard: true, page: "b" }),
      }),
    ).toEqual({ ownPages: {}, stage: "left" });
  });
});
