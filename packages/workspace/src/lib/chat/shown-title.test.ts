import { describe, expect, it } from "vitest";

import { shownTitleFrom } from "./shown-title";

describe("shownTitleFrom", () => {
  it.each([
    ["**Trip** to [Lisbon](https://example.com)", "Trip to Lisbon"],
    ["`snake_case` names", "snake_case names"],
    ["***", "***"],
  ])("shows %j as %j", (title, shown) => {
    expect(shownTitleFrom(title, "")).toBe(shown);
  });
});
