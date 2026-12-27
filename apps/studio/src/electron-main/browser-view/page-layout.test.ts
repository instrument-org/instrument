import { describe, expect, it } from "vitest";

import { pageLayoutOf } from "./page-layout";
import { zoomPageAlone } from "./site-zoom";

/** A page as main sees it, laid out `width` wide at a zoom of `factor`. */
function fakePage(
  width: unknown,
  factor: number,
  mode = "isolated",
  url = "https://example.com/",
) {
  return {
    executeJavaScriptInIsolatedWorld: () => Promise.resolve(width),
    getURL: () => url,
    getZoomFactor: () => factor,
    getZoomMode: () => mode,
    isDestroyed: () => false,
    setZoomFactor: () => undefined,
  };
}

/** One the agent's side zoomed on its own. */
function agentsPage(width: number, factor: number) {
  const page = fakePage(width, factor);
  zoomPageAlone(page as never, factor);
  return page;
}

describe("pageLayoutOf", () => {
  it.each([
    ["no one's zoom", fakePage(980, 1), { width: 980, zoom: 1 }],
    [
      "the agent's zoom, apart from the site's",
      agentsPage(1024, 0.9),
      { width: 1024, zoom: 0.9, zoomedBy: "agent" },
    ],
    [
      "the person's zoom, through the site's",
      fakePage(760, 1.25),
      { width: 760, zoom: 1.25, zoomedBy: "person" },
    ],
    [
      "the agent's side back at 100%",
      agentsPage(1200, 1),
      { width: 1200, zoom: 1 },
    ],
    ["a PDF, which zooms itself", fakePage(980, 1, "manual"), undefined],
    [
      "a file, which lays out at its side's width",
      fakePage(
        520,
        1,
        undefined,
        "file:///Users/mac-user/Practice%20page/index.html",
      ),
      undefined,
    ],
    ["a page that answered nothing", fakePage(undefined, 1), undefined],
  ])("%s", async (_case, page, layout) => {
    expect(await pageLayoutOf(page as never)).toEqual(layout);
  });
});
