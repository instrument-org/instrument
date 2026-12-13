import { describe, expect, it } from "vitest";

import { destinationParts, mailtoAddress, webUrl } from "./link-target";

const parts = (href: string) => destinationParts(new URL(href));

describe("mailtoAddress", () => {
  it.each([
    ["mailto:sam@example.com", "sam@example.com"],
    ["MAILTO:sam@example.com", "sam@example.com"],
    ["mailto:sam@example.com?subject=Hi%20there", "sam@example.com"],
    ["mailto:sam%40example.com", "sam@example.com"],
    ["https://example.com", null],
    ["mailto:", null],
    ["mailto:not-an-address", null],
  ])("reads %j as %j", (href, expected) => {
    expect(mailtoAddress(href)).toBe(expected);
  });

  it("keeps a raw address that is not valid percent-encoding", () => {
    expect(mailtoAddress("mailto:100%@example.com")).toBe("100%@example.com");
  });
});

describe("destinationParts", () => {
  it.each([
    [
      "https://channels.example.org",
      ["https://", "", "channels.example.org", "/"],
    ],
    [
      "https://channels.example.org/rotation?team=core#today",
      ["https://", "", "channels.example.org", "/rotation?team=core#today"],
    ],
    ["http://localhost:5173/x", ["http://", "", "localhost:5173", "/x"]],
    // Credentials are their own piece, never part of the host. They are chosen
    // by whoever wrote the href and decide nothing about where it goes, so the
    // renderer mutes them with the scheme.
    [
      "https://sam:hunter2@example.com/x",
      ["https://", "sam:hunter2@", "example.com", "/x"],
    ],
    // The one that matters: a username shaped like the host the reader was
    // expecting. Split off, `evil.test` is the only thing said at full
    // strength; folded into the authority it opened on `github.com`.
    [
      "https://github.com@evil.test/x",
      ["https://", "github.com@", "evil.test", "/x"],
    ],
  ])("splits %j", (href, expected) => {
    const { authority, credentials, scheme, tail } = parts(href);

    expect([scheme, credentials, authority, tail]).toEqual(expected);
  });

  // A label can carry lookalike glyphs and bidi controls. What the parser
  // resolved cannot, which is the whole reason this is read off the URL.
  it("prints a host in punycode and a path percent-encoded", () => {
    expect(parts("https://аcme.com/é")).toMatchObject({
      authority: "xn--cme-5cd.com",
      tail: "/%C3%A9",
    });
  });

  it("stands in for the rest of a tail nobody is going to read", () => {
    const { authority, tail } = parts(
      `https://example.com/x?q=${"tracking".repeat(60)}`,
    );

    expect(authority).toBe("example.com");
    expect(tail).toHaveLength(181);
    expect(tail.endsWith("…")).toBe(true);
  });
});

describe("webUrl", () => {
  it.each(["https://example.com", "http://localhost:5173"])(
    "recognizes %j as a page",
    (href) => {
      expect(webUrl(href)?.href).toBeDefined();
    },
  );

  it.each(["mailto:sam@example.com", "data:text/plain,hi", "not a url"])(
    "leaves %j to somebody else",
    (href) => {
      expect(webUrl(href)).toBeUndefined();
    },
  );
});
