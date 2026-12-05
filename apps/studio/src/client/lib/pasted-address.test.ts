import { describe, expect, it } from "vitest";

import { joinedWrappedAddress, pastedAddress } from "./pasted-address";

const LINK = "instrument://files?path=~%2Fnotes.md";

describe("joinedWrappedAddress", () => {
  it.each([
    [
      "an app link a terminal wrapped and indented",
      "  instrument://files?path=~%2Fnotes.md&group=Release%20re\n  lease\n",
      "instrument://files?path=~%2Fnotes.md&group=Release%20release",
    ],
    [
      "a web address over three lines",
      "https://example.com/a/very/\n  long/path\n  ?q=1",
      "https://example.com/a/very/long/path?q=1",
    ],
    ["one line", "https://example.com/", undefined],
    [
      "addresses one to a line",
      "https://example.com/\n  https://example.org/",
      undefined,
    ],
    [
      "a line that is not indented",
      "https://example.com/\nthoughts?",
      undefined,
    ],
    ["words under the address", "https://example.com/\n  see this", undefined],
    ["words that start no address", "look at\n  this", undefined],
    ["a path, which a message box keeps", "/Users/me/no\n  tes.md", undefined],
  ])("%s", (_name, text, joined) => {
    expect(joinedWrappedAddress(text)).toBe(joined);
  });
});

describe("pastedAddress", () => {
  it.each([
    ["a line break after it", `${LINK}\n`, LINK],
    ["spaces around it", `  ${LINK}  `, LINK],
    [
      "a space no one sees after it",
      "https://example.com/a\u00A0",
      "https://example.com/a",
    ],
    ["a terminal's wrap", "instrument://files?path=~%2Fno\r\n  tes.md", LINK],
    [
      "a wrapped path",
      "~/visual-answers/2026-12-04-no\n  tes.md",
      "~/visual-answers/2026-12-04-notes.md",
    ],
    ["backticks", "`https://example.com/a`", "https://example.com/a"],
    ["straight quotes", '"https://example.com/a"', "https://example.com/a"],
    ["angle brackets", "<https://example.com/a>", "https://example.com/a"],
    ["curly quotes", "“~/notes.md”", "~/notes.md"],
    [
      "curly quotes around a path with a space",
      "“/Users/me/Mobile Documents”",
      "/Users/me/Mobile Documents",
    ],
    ["parentheses", "(file:///Users/me/notes.md)", "file:///Users/me/notes.md"],
    [
      "a zero-width space inside",
      "https://example.com/do\u200Bcs",
      "https://example.com/docs",
    ],
    ["the address as it stands", LINK, undefined],
    ["a path as it stands", "/Users/me/Mobile Documents", undefined],
    ["a bare name, whose marks may be meant", "`README.md`", undefined],
    ["a domain without a scheme", "example.com\n", undefined],
    ["words", "  hello there\n", undefined],
    ["two addresses", "https://example.com/\nhttps://example.org/", undefined],
    [
      "an address with words under it",
      "https://example.com/\n  see this",
      undefined,
    ],
    [
      "a trailing period, left as Chrome leaves it",
      "https://example.com/a.",
      undefined,
    ],
    ["a Markdown link", "[Notes](https://example.com/a)", undefined],
  ])("%s", (_name, text, address) => {
    expect(pastedAddress(text)).toBe(address);
  });
});
