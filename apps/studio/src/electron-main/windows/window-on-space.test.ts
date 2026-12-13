import { describe, expect, it } from "vitest";

import { windowOnActiveSpace } from "./window-on-space";

describe("windowOnActiveSpace", () => {
  it.each<[string, Record<string, boolean | undefined>, string | null]>([
    [
      "takes the window last in front of those on the Space",
      { a: false, b: true, c: true },
      "b",
    ],
    [
      "opens a new window where none is on the Space",
      { a: false, b: false },
      "new",
    ],
    ["passes over a window with no answer", { a: undefined, b: false }, "new"],
    [
      "takes the window last in front where no window answers",
      { a: undefined, b: undefined },
      "a",
    ],
    ["finds none with no window open", {}, null],
  ])("%s", (_label, onSpace, expected) => {
    expect(windowOnActiveSpace(Object.keys(onSpace), (w) => onSpace[w])).toBe(
      expected,
    );
  });
});
