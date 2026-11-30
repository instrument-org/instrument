import { describe, expect, it } from "vitest";

import { hasNoPlan } from "./ai-apps";

describe("hasNoPlan", () => {
  it.each([
    ["none is signed in", { chatgpt: false, claude: false, grok: false }, true],
    ["one is signed in", { chatgpt: false, claude: true, grok: false }, false],
    ["the plans have not answered yet", undefined, false],
  ])("when %s", (_, plans, expected) => {
    expect(hasNoPlan(plans)).toBe(expected);
  });
});
