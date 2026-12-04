import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

const { keychainGuidePage } = await import("./keychain-guide");

const LOOK = { serifFont: "" };

/** The page's words and links, without its markup. */
function textOf(html: string) {
  const body = html.slice(html.indexOf("<main>"));
  const links = [...body.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  const words = body
    .replaceAll(/<svg[\s\S]*?<\/svg>/g, "")
    .replaceAll(/<[^>]+>/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return { links, words };
}

describe("keychainGuidePage", () => {
  it("says to click Always Allow, with Continue, before the prompt", () => {
    expect(textOf(keychainGuidePage("before", LOOK))).toMatchInlineSnapshot(`
      {
        "links": [
          "keychain-guide:continue",
        ],
        "words": [
          "Let Instrument use your saved sign-ins",
          "Your Mac will ask for your password next. Type it, then click Always Allow.",
          "Continue",
        ],
      }
    `);
  });

  it("drops Continue and keeps the line while the prompt is up", () => {
    expect(textOf(keychainGuidePage("asking", LOOK))).toMatchInlineSnapshot(`
      {
        "links": [],
        "words": [
          "Type the password you use to unlock your Mac, then click Always Allow.",
        ],
      }
    `);
  });

  it("offers to ask again after a Deny", () => {
    expect(textOf(keychainGuidePage("denied", LOOK))).toMatchInlineSnapshot(`
      {
        "links": [
          "keychain-guide:ask-again",
          "keychain-guide:start",
        ],
        "words": [
          "Instrument can’t use your saved sign-ins",
          "You’ll stay signed out until you allow it. Click Ask again, then Always Allow.",
          "Ask again",
          "Start without them",
        ],
      }
    `);
  });
});
