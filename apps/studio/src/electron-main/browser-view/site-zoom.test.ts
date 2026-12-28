import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applySiteZoom,
  rememberedSiteZoom,
  rememberSiteZoom,
  siteZoomKey,
  startPageZoom,
  zoomAroundPages,
  zoomPageAlone,
  zoomPageForPerson,
} from "./site-zoom";

const mocks = vi.hoisted(() => ({
  writes: 0,
  zooms: {} as Record<string, number>,
}));

vi.mock("@/electron-main/stores/workspace/site-zooms", () => ({
  getSiteZoomsStore: () => ({
    get: () => structuredClone(mocks.zooms),
    set: (_key: string, zooms: Record<string, number>) => {
      mocks.writes += 1;
      mocks.zooms = zooms;
    },
  }),
}));

beforeEach(() => {
  mocks.writes = 0;
  mocks.zooms = {};
});

const session = {};

/** A page as main sees it, zoomed as Chromium zooms it. */
function fakePage(url: string, mode = "isolated") {
  const page = {
    factor: 1,
    getURL: () => url,
    isDestroyed: () => false,
    once: vi.fn(),
    session,
    getZoomFactor: () => page.factor,
    getZoomMode: () => page.mode,
    mode,
    setZoomFactor: vi.fn((factor: number) => {
      page.factor = factor;
    }),
    setZoomMode: vi.fn((next: string) => {
      page.mode = next;
    }),
  };
  return page;
}

describe("siteZoomKey", () => {
  it.each([
    ["https://example.com/a?b=1#c", "example.com"],
    ["http://Example.COM:8080/", "example.com"],
    ["https://www.example.com./path", "www.example.com"],
    ["https://[::1]:3000/", "[::1]"],
    ["https://xn--bcher-kva.example/", "xn--bcher-kva.example"],
    ["https://bücher.example/", "xn--bcher-kva.example"],
    [
      "file:///Users/mac-user/site/index.html",
      "file:///Users/mac-user/site/index.html",
    ],
    [
      "file:///Users/mac-user/site/index.html?x=1#top",
      "file:///Users/mac-user/site/index.html?x=1",
    ],
    ["file://server/share/page.html", "server"],
    ["about:blank", null],
    ["data:text/html,hi", null],
    ["blob:https://example.com/0b1c", null],
    ["not a url", null],
  ])("keys %s as %s", (url, key) => {
    expect(siteZoomKey(url)).toBe(key);
  });
});

describe("rememberSiteZoom", () => {
  it("remembers a zoom for the host, and forgets it at 100%", () => {
    rememberSiteZoom("https://example.com/a", 1.25);
    expect(mocks.zooms).toEqual({ "example.com": 1.25 });
    expect(rememberedSiteZoom("https://example.com/b")).toBe(1.25);
    rememberSiteZoom("https://example.com/c", 1);
    expect(mocks.zooms).toEqual({});
    expect(rememberedSiteZoom("https://example.com/b")).toBeUndefined();
  });

  it("writes nothing for an address with no host that is not a file, or a zoom it has", () => {
    rememberSiteZoom("about:blank", 1.5);
    rememberSiteZoom("https://example.com/", 1);
    expect(mocks.writes).toBe(0);
    rememberSiteZoom("https://example.com/", 1.5);
    rememberSiteZoom("https://example.com/", 1.5);
    expect(mocks.writes).toBe(1);
  });
});

describe("zoomPageForPerson", () => {
  it("zooms the page with its site and remembers it", () => {
    const page = fakePage("https://example.com/a");
    zoomPageForPerson(page as never, 1.5);
    expect(page.setZoomFactor).toHaveBeenCalledWith(1.5);
    expect(page.setZoomMode).not.toHaveBeenCalled();
    expect(mocks.zooms).toEqual({ "example.com": 1.5 });
  });

  it("takes the other pages on the site along, but one an agent zoomed", () => {
    const page = fakePage("https://example.com/a");
    const beside = fakePage("https://example.com/b");
    const agents = fakePage("https://example.com/c");
    const elsewhere = fakePage("https://other.example/");
    for (const each of [page, beside, agents, elsewhere]) {
      startPageZoom(each as never);
    }
    zoomPageAlone(agents as never, 0.9);
    zoomPageForPerson(page as never, 1.5);
    expect(
      [page, beside, agents, elsewhere].map(({ factor }) => factor),
    ).toEqual([1.5, 1.5, 0.9, 1]);
    // Zoomed by the person, the agent's page is one of its site's again.
    zoomPageForPerson(agents as never, 1.1);
    zoomPageForPerson(page as never, 1.25);
    expect(agents.factor).toBe(1.25);
  });

  it("tells a PDF viewer the zoom and remembers nothing for its site", () => {
    const page = fakePage("https://example.com/paper.pdf", "manual");
    zoomPageForPerson(page as never, 1.1);
    expect(page.setZoomMode).not.toHaveBeenCalled();
    expect(page.setZoomFactor).toHaveBeenCalledWith(1.1);
    expect(mocks.writes).toBe(0);
  });
});

describe("applySiteZoom", () => {
  it("gives a page committing on a site the site's zoom", () => {
    mocks.zooms = { "example.com": 1.75 };
    const page = fakePage("https://example.com/a");
    expect(applySiteZoom(page as never, "https://example.com/a")).toBe(true);
    expect(page.factor).toBe(1.75);
    // Already at it, as Chromium keeps a site's zoom for the run.
    expect(applySiteZoom(page as never, "https://example.com/b")).toBe(false);
  });

  it("leaves a site with no zoom remembered, and a page zoomed on its own", () => {
    mocks.zooms = { "example.com": 1.75 };
    const elsewhere = fakePage("https://other.example/");
    expect(applySiteZoom(elsewhere as never, "https://other.example/")).toBe(
      false,
    );
    const agents = fakePage("https://example.com/");
    zoomPageAlone(agents as never, 0.9);
    agents.setZoomFactor.mockClear();
    expect(applySiteZoom(agents as never, "https://example.com/")).toBe(false);
    expect(agents.setZoomFactor).not.toHaveBeenCalled();
  });

  it("takes a page that left a PDF back out of the viewer's own zoom", () => {
    const page = fakePage("https://example.com/paper.pdf", "manual");
    page.factor = 1.4;
    applySiteZoom(page as never, "https://example.com/a");
    expect(page.mode).toBe("isolated");
    expect(page.factor).toBe(1);
  });
});

describe("zoomAroundPages", () => {
  it("leaves every page at its zoom as the window's is copied onto them", () => {
    const pages = [
      fakePage("https://example.com/"),
      fakePage("https://zoomed.example/"),
      fakePage("https://example.com/paper.pdf", "manual"),
    ];
    const factors = [1, 1.5, 1.1];
    for (const [at, page] of pages.entries()) {
      startPageZoom(page as never);
      page.factor = factors[at] ?? 1;
    }
    pages[2]!.mode = "manual";
    const [plain] = pages;
    plain!.setZoomFactor.mockClear();
    zoomAroundPages(() => {
      // As Chromium does: the window's zoom onto each page that takes one.
      for (const page of pages) {
        if (page.mode !== "disabled") {
          page.factor = 1.25;
        }
      }
    });
    expect(pages.map(({ factor }) => factor)).toEqual(factors);
    expect(pages.map(({ mode }) => mode)).toEqual([
      "isolated",
      "isolated",
      "manual",
    ]);
    // Never zoomed and set back, which would lay it out again.
    expect(plain!.setZoomFactor).not.toHaveBeenCalled();
  });
});
