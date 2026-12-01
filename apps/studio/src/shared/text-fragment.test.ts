import { describe, expect, it } from "vitest";

import { hasTextDirective, linkToHighlight } from "./text-fragment";

describe("linkToHighlight", () => {
  it.each([
    [
      "a short selection by its words",
      "https://a.test/p",
      "lazy dog",
      "https://a.test/p#:~:text=lazy%20dog",
    ],
    [
      "separators escaped",
      "https://a.test/p",
      "well-known, a & b",
      "https://a.test/p#:~:text=well%2Dknown%2C%20a%20%26%20b",
    ],
    [
      "whitespace collapsed",
      "https://a.test/p",
      "  lazy \t dog  ",
      "https://a.test/p#:~:text=lazy%20dog",
    ],
    [
      "a long selection by its ends",
      "https://a.test/p",
      "one two three four five six seven eight nine ten eleven",
      "https://a.test/p#:~:text=one%20two%20three%20four%20five,seven%20eight%20nine%20ten%20eleven",
    ],
    [
      "across blocks by the first and last block",
      "https://a.test/p",
      "Heading\n\nFirst words of the body here and more",
      "https://a.test/p#:~:text=Heading,the%20body%20here%20and%20more",
    ],
    [
      "an earlier passage replaced",
      "https://a.test/p#:~:text=old",
      "new",
      "https://a.test/p#:~:text=new",
    ],
    [
      "a plain fragment kept",
      "https://a.test/p#intro",
      "new",
      "https://a.test/p#intro:~:text=new",
    ],
  ])("%s", (_name, page, selection, expected) => {
    expect(linkToHighlight(page, selection)).toBe(expected);
  });

  it("is undefined for a selection with no words", () => {
    expect(linkToHighlight("https://a.test/p", " \n ")).toBeUndefined();
  });
});

describe("hasTextDirective", () => {
  it.each([
    ["https://a.test/p#:~:text=a", true],
    ["https://a.test/p#intro:~:text=a", true],
    ["https://a.test/p#intro", false],
    ["https://a.test/p?q=:~:", false],
  ])("%s", (url, expected) => {
    expect(hasTextDirective(url)).toBe(expected);
  });
});
