import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

const { keychainGuidePage } = await import("./keychain-guide");

const LOOK = {
  appIcon: "data:image/png;base64,AAAA",
  productName: "Instrument",
  serifFont: "",
};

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
  it("shows the prompt's picture and Continue before the prompt", () => {
    expect(textOf(keychainGuidePage("before", LOOK))).toMatchInlineSnapshot(`
      {
        "links": [
          "keychain-guide:continue",
        ],
        "words": [
          "Let Instrument use your saved sign-ins",
          "Your Mac will ask for the password you use to unlock it. Type it, then click Always Allow.",
          "Instrument wants to use your confidential information stored in “Instrument Safe Storage” in your keychain.",
          "To allow this, enter the “login” keychain password.",
          "Password:",
          "?",
          "Always Allow",
          "Deny",
          "Allow",
          "Continue",
        ],
      }
    `);
  });

  it("drops Continue while the prompt is up", () => {
    expect(textOf(keychainGuidePage("asking", LOOK)).links).toEqual([]);
  });

  it("offers to ask again after a Deny", () => {
    expect(textOf(keychainGuidePage("denied", LOOK))).toMatchInlineSnapshot(`
      {
        "links": [
          "keychain-guide:ask-again",
          "keychain-guide:start",
        ],
        "words": [
          "Instrument can’t use your saved sign-ins yet",
          "You clicked Deny, so your Mac kept them locked. Click Ask again, then Always Allow, to get these back:",
          "Your Instrument account",
          "Apps you connected, like Gmail or Slack",
          "API keys and AI accounts you added",
          "Websites you were signed into in Instrument are now signed out. You’ll need to sign in to them again.",
          "Ask again",
          "Start without them",
          "If you start without them, Instrument asks again the next time it opens.",
        ],
      }
    `);
  });

  it("names the item as the prompt does, by the app's product name", () => {
    expect(
      keychainGuidePage("before", {
        ...LOOK,
        productName: "Instrument Preview (a<b)",
      }),
    ).toContain("“Instrument Preview (a&lt;b) Safe Storage”");
  });
});
