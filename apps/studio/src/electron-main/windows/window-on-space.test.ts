import { describe, expect, it } from "vitest";

import { windowOnActiveSpace } from "./window-on-space";

describe("windowOnActiveSpace", () => {
  it.each<
    [string, Record<string, boolean | undefined>, boolean, string | null]
  >([
    [
      "takes the window last in front of those on the Space",
      { a: false, b: true, c: true },
      false,
      "b",
    ],
    [
      "opens a new window where none is on the Space",
      { a: false, b: false },
      true,
      "new",
    ],
    [
      "takes the window last in front where none is on the Space and no new one is wanted",
      { a: false, b: false },
      false,
      "a",
    ],
    [
      "passes over a window with no answer",
      { a: undefined, b: false },
      true,
      "new",
    ],
    [
      "takes the window last in front where no window answers",
      { a: undefined, b: undefined },
      true,
      "a",
    ],
    ["finds none with no window open", {}, true, null],
  ])("%s", (_label, onSpace, orNew, expected) => {
    expect(
      windowOnActiveSpace(Object.keys(onSpace), (w) => onSpace[w], { orNew }),
    ).toBe(expected);
  });
});
