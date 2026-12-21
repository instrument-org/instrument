import { describe, expect, it } from "vitest";

import { tidyLink, titleLabel } from "./tidy-link";

describe("tidyLink", () => {
  it.each([
    ["https://react.dev/", "react.dev", false],
    [
      "https://www.amazon.com/dp/B004VCT1P8?th=1",
      "amazon.com/dp/B004VCT1P8?th=1",
      false,
    ],
    [
      "https://www.giro.com/product/fixture-mips-ii-youth-helmet/100000001400000351.html",
      "giro.com/product/…/100000001400000351.html",
      false,
    ],
    [
      "https://www.zendesk.com/service/pricing/?utm_source=newsletter&utm_campaign=q4-plans",
      "zendesk.com/service/pricing",
      true,
    ],
    [
      "https://www.freshworks.com/freshdesk/pricing/compare-plans/?tab=annual&currency=USD",
      "freshworks.com/freshdesk/…/compare-plans",
      true,
    ],
    [
      "https://example.com/documentation-and-guides/getting-started/install-on-macos-and-windows",
      "example.com/…/install-on-macos-and-windows",
      false,
    ],
    [
      "https://blog.sydorets.com/en/posts/steak/",
      "blog.sydorets.com/en/posts/steak",
      false,
    ],
    [
      "https://fr.wikipedia.org/wiki/Caf%C3%A9_de_Flore",
      "fr.wikipedia.org/wiki/Café_de_Flore",
      false,
    ],
    // A space and a direction override stay escaped.
    [
      "https://example.com/a%20b/%E2%80%AEtxt",
      "example.com/a%20b/%E2%80%AEtxt",
      false,
    ],
  ])("shows %s as %s", (href, shown, cut) => {
    expect(tidyLink(href, href)).toMatchObject({ cut, shown });
  });

  it("shows escaped parentheses as themselves", () => {
    const href =
      "https://commons.wikimedia.org/wiki/File:Joseph_Severn_%281793-1879%29_-_Ariel.jpg";
    expect(tidyLink(href, href)).toEqual({
      cut: true,
      shown: "commons.wikimedia.org/wiki/File:Joseph_Severn_(1793",
    });
  });

  it("tidies a www. link the parser gave a scheme", () => {
    expect(tidyLink("http://www.nytimes.com", "www.nytimes.com")).toEqual({
      cut: false,
      shown: "nytimes.com",
    });
  });

  it.each([
    ["words someone chose", "https://example.com/page", "the page"],
    ["a mail link", "mailto:a@example.com", "mailto:a@example.com"],
    ["an app link", "instrument://chat/x", "instrument://chat/x"],
    [
      "an address with a user in it",
      "https://github.com@evil.test/x",
      "https://github.com@evil.test/x",
    ],
  ])("leaves %s alone", (_, href, label) => {
    expect(tidyLink(href, label)).toBeUndefined();
  });
});

describe("titleLabel", () => {
  it.each([
    [
      "Amazon.com: Voss Artesian Water (Still) Glass Bottles, 27.1-Ounce (Pack of 6) : Grocery & Gourmet Food",
      "https://www.amazon.com/dp/B004VCT1P8",
      "Voss Artesian Water (Still) Glass Bottles, 27.1-Ounce (Pack of 6) : Grocery &…",
    ],
    [
      "The Best Chili Recipe | Serious Eats",
      "https://www.seriouseats.com/chili",
      "The Best Chili Recipe",
    ],
    [
      "Fix the login loop · Issue #12 · acme/app · GitHub",
      "https://github.com/acme/app/issues/12",
      "Fix the login loop · Issue #12 · acme/app",
    ],
    [
      "Café de Flore - Wikipedia",
      "https://fr.wikipedia.org/wiki/Caf%C3%A9_de_Flore",
      "Café de Flore",
    ],
    // A colon inside the title, with no site name around it, stays.
    [
      "Ask HN: What are you working on?",
      "https://news.ycombinator.com/item?id=1",
      "Ask HN: What are you working on?",
    ],
    [
      "File:Joseph Severn - Ariel riding on a Bat.jpg - Wikimedia Commons",
      "https://commons.wikimedia.org/wiki/File:Joseph_Severn.jpg",
      "File:Joseph Severn - Ariel riding on a Bat.jpg",
    ],
    [
      "ElevenLabs: Create natural AI voices instantly in any language | Product Hunt",
      "https://www.producthunt.com/products/elevenlabs",
      "ElevenLabs: Create natural AI voices instantly in any language",
    ],
    [
      "Download and Install Code Signing Certificate :: GlobalSign Support",
      "https://support.globalsign.com/code-signing/install",
      "Download and Install Code Signing Certificate",
    ],
    // The site's name alone is what a page behind a sign-in answers with.
    ["Notion", "https://app.notion.com/p/d2344fda0d8a", undefined],
    ["Reddit", "https://www.reddit.com/r/espresso/", undefined],
    ["X", "https://x.com/acme/status/1", undefined],
    [
      '(1) Acme on X: "Mix flour first" / X',
      "https://x.com/acme/status/1",
      'Acme on X: "Mix flour first"',
    ],
    [
      "(500) Days of Summer - Wikipedia",
      "https://en.wikipedia.org/wiki/500_Days_of_Summer",
      "(500) Days of Summer",
    ],
  ])("labels %s", (title, href, label) => {
    expect(titleLabel(title, href)).toBe(label);
  });
});
