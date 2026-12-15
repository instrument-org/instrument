import { describe, expect, it } from "vitest";

import { pageLayoutOf } from "./page-layout";

/** A page as main sees it, laid out `width` wide at a zoom of `factor`. */
function fakePage(
  width: unknown,
  factor: number,
  mode: string,
  url = "https://example.com/",
) {
  return {
    executeJavaScriptInIsolatedWorld: () => Promise.resolve(width),
    getURL: () => url,
    getZoomFactor: () => factor,
    getZoomMode: () => mode,
    isDestroyed: () => false,
  };
}

describe("pageLayoutOf", () => {
  it.each([
    ["no one's zoom", fakePage(980, 1, "default"), { width: 980, zoom: 1 }],
    [
      "the agent's zoom, isolated from the site's",
      fakePage(1024, 0.9, "isolated"),
      { width: 1024, zoom: 0.9, zoomedBy: "agent" },
    ],
    [
      "the person's zoom, through the site's",
      fakePage(760, 1.25, "default"),
      { width: 760, zoom: 1.25, zoomedBy: "person" },
    ],
    [
      "the agent's side back at 100%",
      fakePage(1200, 1, "isolated"),
      { width: 1200, zoom: 1 },
    ],
    ["a PDF, which zooms itself", fakePage(980, 1, "manual"), undefined],
    [
      "a file, which lays out at its side's width",
      fakePage(
        520,
        1,
        "default",
        "file:///Users/mac-user/Practice%20page/index.html",
      ),
      undefined,
    ],
    [
      "a page that answered nothing",
      fakePage(undefined, 1, "default"),
      undefined,
    ],
  ])("%s", async (_case, page, layout) => {
    expect(await pageLayoutOf(page as never)).toEqual(layout);
  });
});
