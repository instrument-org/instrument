import { describe, expect, it } from "vitest";

import { cutNote, cutText } from "./cut-note";

describe("cutNote", () => {
  it.each([
    [
      1200,
      "Showing the first 20 of 1,200 notes. Pass a larger limit for the rest.",
    ],
    [
      undefined,
      "Showing the first 20 notes; there are more. Pass a larger limit for the rest.",
    ],
  ])(
    "says how many of %s are shown, and the way to the rest",
    (total, said) => {
      expect(
        cutNote({
          rest: "Pass a larger limit for the rest.",
          shown: 20,
          total,
          what: "notes",
        }),
      ).toBe(said);
    },
  );
});

describe("cutText", () => {
  it("gives a text that just fits whole", () => {
    expect(cutText("abcdefgh", 8, "the file has the rest")).toBe("abcdefgh");
  });

  it("says where it cut, so the first part is not taken for the whole", () => {
    expect(cutText("a".repeat(12), 8, "the file has the rest")).toBe(
      "aaaaaaaa… [cut at 8 of 12 characters; the file has the rest]",
    );
  });

  it("never cuts an emoji in two", () => {
    expect(cutText("abc🙈def", 4, "the file has the rest")).toBe(
      "abc… [cut at 4 of 8 characters; the file has the rest]",
    );
  });
});
