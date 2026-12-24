import { describe, expect, it } from "vitest";

import { renderAuthPage } from "./page";

// A jsdom test for the page's own scripts, which only run in a document.
describe("renderAuthPage", () => {
  it("takes the callback's token out of the address it landed on", async () => {
    const page = await renderAuthPage({
      email: "person@example.com",
      kind: "signed-in",
      service: { name: "Google" },
    });
    history.replaceState(null, "", "/auth/callback/instrument?state=s&token=t");
    const parsed = new DOMParser().parseFromString(String(page), "text/html");
    // An inline script appended to the live document runs as the browser
    // would run it.
    for (const script of parsed.head.querySelectorAll("script:not([src])")) {
      const live = document.createElement("script");
      live.textContent = script.textContent;
      document.head.append(live);
    }
    expect(location.pathname + location.search).toBe(
      "/auth/callback/instrument",
    );
  });

  it("offers the way back to the app only outside it", async () => {
    const outcome = {
      kind: "connected",
      service: { name: "ChatGPT" },
    } as const;
    const back = 'href="instrument';
    expect(String(await renderAuthPage(outcome))).toContain(back);
    expect(
      String(await renderAuthPage(outcome, { inApp: true })),
    ).not.toContain(back);
  });

  // An SVG that is a full square of its own color (Dropbox), once drawn as a
  // glyph inside a white plate.
  it.each([
    ["a full square", { height: 1, solidity: 1, width: 1, x: 0, y: 0 }, false],
    ["a glyph", { height: 0.5, solidity: 0.4, width: 1, x: 0, y: 0.25 }, true],
  ])(
    "draws %s on a white plate only for a glyph",
    async (_, ink, isOnWhite) => {
      const page = await renderAuthPage({
        kind: "connected",
        service: {
          mark: { ink: { light: 0.2, ...ink }, src: "data:image/svg+xml,x" },
          name: "Example",
        },
      });
      const parsed = new DOMParser().parseFromString(String(page), "text/html");
      const mark = parsed.querySelector('img[alt="Example"]');
      expect(mark).not.toBeNull();
      expect(mark?.closest(".bg-white") !== null).toBe(isOnWhite);
    },
  );
});
