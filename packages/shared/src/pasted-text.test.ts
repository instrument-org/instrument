import { describe, expect, it } from "vitest";

import {
  foldsIntoToken,
  pastedLength,
  pastedTextToken,
  renderPastedAsText,
  splitPastedText,
  stripPastedText,
} from "./pasted-text";

describe("splitPastedText", () => {
  it("reads a paste back whole, a closing tag inside it included", () => {
    const paste = "a\n</pasted_text>\nb";
    const value = `Compare ${pastedTextToken(paste)} with ours.`;
    expect(splitPastedText(value)).toEqual([
      { text: "Compare ", type: "text" },
      { text: paste, type: "pasted" },
      { text: " with ours.", type: "text" },
    ]);
  });

  it("leaves a tag whose length does not end at a closing tag as typed text", () => {
    const value = '<pasted_text chars="3">abcd</pasted_text>';
    expect(splitPastedText(value)).toEqual([{ text: value, type: "text" }]);
  });

  it("finds a real paste after a false start", () => {
    const value = `<pasted_text chars="99">x ${pastedTextToken("hi")}`;
    expect(splitPastedText(value)).toEqual([
      { text: '<pasted_text chars="99">x ', type: "text" },
      { text: "hi", type: "pasted" },
    ]);
  });
});

it("renders pastes as their words for copying", () => {
  expect(renderPastedAsText(`a ${pastedTextToken("b\nc")} d`)).toBe("a b\nc d");
});

it("counts the characters carried as pastes", () => {
  expect(
    pastedLength(`${pastedTextToken("abc")} and ${pastedTextToken("de")}`),
  ).toBe(5);
});

describe("stripPastedText", () => {
  it("keeps what was typed around the pastes", () => {
    expect(stripPastedText(`Compare ${pastedTextToken("x,y")} please`)).toBe(
      "Compare please",
    );
  });

  it("falls back to the start of the paste when nothing was typed", () => {
    expect(stripPastedText(` ${pastedTextToken("x".repeat(600))}`)).toBe(
      "x".repeat(500),
    );
  });
});

const lines = (count: number) =>
  Array.from({ length: count }, () => "a").join("\n");

it.each([
  ["a short line", "hello", false],
  ["2,000 characters", "x".repeat(2000), true],
  ["12 short lines", lines(12), true],
  ["11 lines and a final break", `${lines(11)}\n`, false],
])("folds %s into a token: %s", (_, text, folds) => {
  expect(foldsIntoToken(text)).toBe(folds);
});
