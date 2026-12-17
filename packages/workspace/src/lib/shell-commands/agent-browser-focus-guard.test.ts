import { describe, expect, it } from "vitest";

import {
  describeInvocation,
  focusLostAfter,
  sendsToFocus,
} from "./agent-browser-focus-guard";

describe("focusLostAfter", () => {
  it.each([
    { args: ["click", "@e6"], name: "a failed interaction" },
    { args: ["wait", "--text", "Results"], name: "a failed wait" },
    { args: ["tab", "t2"], name: "a failed tab switch" },
    { args: ["find", "label", "To", "fill", "a@b.c"], name: "a failed find" },
    { args: ["find", "text", "Search"], name: "a failed find that clicks" },
    { args: ["keyboard", "inserttext", "query"], name: "failed typing" },
  ])("loses focus at $name", ({ args }) => {
    expect(focusLostAfter(undefined, args, 1)).toBe(describeInvocation(args));
  });

  it.each([
    { args: ["snapshot", "-i"], name: "a failed snapshot" },
    { args: ["tab", "list"], name: "a failed tab list" },
    { args: ["find", "role", "heading", "text"], name: "a failed find read" },
  ])("keeps focus after $name", ({ args }) => {
    expect(focusLostAfter(undefined, args, 1)).toBeUndefined();
    expect(focusLostAfter("click @e6", args, 1)).toBe("click @e6");
  });

  it.each([
    { args: ["fill", "@e6", "x"] },
    { args: ["click", "@e6"] },
    { args: ["find", "placeholder", "Search", "fill", "q"] },
  ])("places focus again on a successful $args", ({ args }) => {
    expect(focusLostAfter("click @e6", args, 0)).toBeUndefined();
  });

  it.each([
    { args: ["open", "https://example.com"], name: "a navigation" },
    { args: ["tab", "t2"], name: "a tab switch" },
    { args: ["click", "@e3", "--new-tab"], name: "a click into a new tab" },
    { args: ["press", "Escape"], name: "Escape" },
  ])("leaves focus unknown after $name", ({ args }) => {
    expect(focusLostAfter("click @e6", args, 0)).toBe("click @e6");
  });

  it("names the latest failure", () => {
    expect(focusLostAfter("click @e6", ["click", "@e7"], 1)).toBe("click @e7");
  });
});

describe("sendsToFocus", () => {
  it.each([
    [["press", "Enter"]],
    [["key", "Meta+a"]],
    [["press", "--", "Delete"]],
    [["keydown", "Shift"]],
    [["keyboard", "type", "hello"]],
    [["keyboard", "inserttext", "hello"]],
    [["clipboard", "paste"]],
  ])("skips %j", (args) => {
    expect(sendsToFocus(args)).toBe(true);
  });

  it.each([
    [["press", "Escape"]],
    [["keyup", "Shift"]],
    [["type", "@e6", "hello"]],
    [["fill", "@e6", "hello"]],
    [["click", "@e6"]],
  ])("runs %j", (args) => {
    expect(sendsToFocus(args)).toBe(false);
  });
});
