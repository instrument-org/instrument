import { describe, expect, it } from "vitest";

import { attributedBody } from "../../test/helpers/messages-database";
import { attributedBodyText } from "./attributed-body";

describe("attributedBodyText", () => {
  it.each([
    ["a short message", "listen to this"],
    ["one past a one-byte length", "x".repeat(0x80)],
    ["a 16-bit length", `https://music.youtube.com/watch?v=${"a".repeat(300)}`],
    ["a 32-bit length", "y".repeat(0x1_0000)],
    ["UTF-8 counted in bytes", "Café 🎶 ünïcödé"],
  ])("reads %s", (_case, text) => {
    expect(attributedBodyText(attributedBody(text))).toBe(text);
  });

  it("drops the mark where an attachment sits", () => {
    expect(attributedBodyText(attributedBody("\uFFFCthis one"))).toBe(
      "this one",
    );
  });

  it.each([
    ["no string in it", Buffer.from("streamtyped NSDictionary")],
    ["a cut-off length", Buffer.from([...Buffer.from("NSString"), 0x2b, 0x81])],
    [
      "a length past the end",
      Buffer.from([...Buffer.from("NSString"), 0x2b, 0x10, 0x41]),
    ],
  ])("answers null for %s", (_case, bytes) => {
    expect(attributedBodyText(bytes)).toBeNull();
  });
});
