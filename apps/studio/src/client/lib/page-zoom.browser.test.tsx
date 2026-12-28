import { afterEach, expect, it, vi } from "vitest";

import { installPageZoom } from "./page-zoom";

const said = () =>
  getComputedStyle(document.documentElement).getPropertyValue("--app-zoom");

afterEach(() => {
  vi.unstubAllGlobals();
  document.adoptedStyleSheets = [];
});

// The page's device px stay as they are here, so a zoom is told as a screen of
// another scale: what a stylesheet sees is only the two multiplied.
it("says the page's zoom, and again on a screen of another scale", () => {
  let zoom = 1.25;
  vi.stubGlobal("api", { pageZoom: () => zoom });
  installPageZoom();
  expect(said()).toBe("1.25");

  zoom = 0.67;
  window.dispatchEvent(new Event("resize"));
  expect(said()).toBe("0.67");
});
