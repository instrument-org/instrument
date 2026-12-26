import { getSiteZoomsStore } from "@/electron-main/stores/workspace/site-zooms";
import { type WebContents } from "electron";

/** Two zoom factors this close are the same zoom. */
const SAME_ZOOM = 0.001;

/**
 * What a page's zoom is remembered under, as Chromium's `HostZoomMap` keys
 * it (`net::GetHostOrSpecFromURL` over the committed address without its
 * fragment): the host, with no port or trailing dot, so every page and tab
 * of a host shares one zoom; and for an address with no host, the address
 * itself, so each local file (`file:///…`) has its own. Null for an address
 * that is not remembered: one that does not parse, and one with no host
 * that is not a file (`about:blank`, `data:`, `blob:`), which Chromium
 * keeps for the run only.
 */
export function siteZoomKey(url: string): null | string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname) {
    return parsed.hostname.replace(/\.$/, "");
  }
  if (parsed.protocol !== "file:") {
    return null;
  }
  parsed.hash = "";
  return parsed.href;
}

/** The zoom a person set for the site at `url`, or nothing where it is 100%. */
export function rememberedSiteZoom(url: string): number | undefined {
  const key = siteZoomKey(url);
  return key === null ? undefined : getSiteZoomsStore().get("zooms")[key];
}

/**
 * Keeps `factor` as the zoom of the site at `url`, as a browser does: 100%
 * is no entry at all.
 */
export function rememberSiteZoom(url: string, factor: number): void {
  const key = siteZoomKey(url);
  if (key === null) {
    return;
  }
  const store = getSiteZoomsStore();
  const zooms = store.get("zooms");
  if (isSameZoom(factor, 1)) {
    if (!(key in zooms)) {
      return;
    }
    delete zooms[key];
  } else {
    if (zooms[key] === factor) {
      return;
    }
    zooms[key] = factor;
  }
  store.set("zooms", zooms);
}

/**
 * Every page drawn inside an app window: a tab's, a popup's, an extension's
 * side panel. Chromium zooms one with the window it is in unless its zoom is
 * its own (`isolated`), so each is, and a site's zoom reaches the pages on it
 * from here.
 */
const pages = new Set<WebContents>();

/** The pages the agent's side zoomed on their own, apart from their site's zoom. */
const zoomedAlone = new WeakSet<WebContents>();

/** Gives a page made just now a zoom of its own, at 100% whatever its window's. */
export function startPageZoom(page: WebContents): void {
  if (page.getZoomMode() !== "isolated") {
    page.setZoomMode("isolated");
  }
  pages.add(page);
  page.once("destroyed", () => {
    pages.delete(page);
  });
}

/**
 * Zooms the windows, with every page in them left at the zoom it has. A
 * window's zoom is copied onto each page in it, whatever the page's mode, and
 * is undone before the page lays out again. A page at 100% is not touched at
 * all: `disabled` holds a page there, so it has nothing to lay out again,
 * where any other gets one layout at the size it already had.
 */
export function zoomAroundPages(zoomWindows: () => void): void {
  const kept = [...pages].flatMap((page) =>
    page.isDestroyed() ? [] : [{ factor: page.getZoomFactor(), page }],
  );
  for (const { factor, page } of kept) {
    if (page.getZoomMode() === "isolated" && isSameZoom(factor, 1)) {
      page.setZoomMode("disabled");
    }
  }
  try {
    zoomWindows();
  } finally {
    for (const { factor, page } of kept) {
      if (page.getZoomMode() === "disabled") {
        page.setZoomMode("isolated");
      }
      if (!isSameZoom(page.getZoomFactor(), factor)) {
        page.setZoomFactor(factor);
      }
    }
  }
}

function isSameZoom(a: number, b: number) {
  return Math.abs(a - b) < SAME_ZOOM;
}

/**
 * Zooms a page for the person, which zooms every page on its site and is
 * remembered for the site. A page an agent's side zoomed on its own rejoins
 * its site first. A page that zooms itself (`manual`: Chromium's PDF viewer,
 * which scales the document to its own fit) is told the zoom and keeps it to
 * itself, as Chrome keeps a PDF's zoom out of its site's.
 */
export function zoomPageForPerson(page: WebContents, factor: number): void {
  page.setZoomFactor(factor);
  if (page.getZoomMode() === "manual") {
    return;
  }
  zoomedAlone.delete(page);
  const url = page.getURL();
  rememberSiteZoom(url, factor);
  const key = siteZoomKey(url);
  for (const other of pages) {
    if (
      other !== page &&
      key !== null &&
      !other.isDestroyed() &&
      other.session === page.session &&
      siteZoomKey(other.getURL()) === key &&
      followsSiteZoom(other)
    ) {
      other.setZoomFactor(factor);
    }
  }
}

function followsSiteZoom(page: WebContents) {
  return page.getZoomMode() !== "manual" && !zoomedAlone.has(page);
}

/**
 * Gives a page that just committed its site's zoom, the one a person set for
 * it or 100%; true when that changed its zoom. A page zoomed on its own keeps
 * its zoom. One leaving a PDF is still in the viewer's `manual` mode, which a
 * PDF arriving takes only after this.
 */
export function applySiteZoom(page: WebContents, url: string): boolean {
  if (zoomedAlone.has(page)) {
    return false;
  }
  if (page.getZoomMode() !== "isolated") {
    page.setZoomMode("isolated");
  }
  const factor = rememberedSiteZoom(url) ?? 1;
  if (isSameZoom(page.getZoomFactor(), factor)) {
    return false;
  }
  page.setZoomFactor(factor);
  return true;
}

/** Zooms a page for the agent's side, apart from its site's zoom. */
export function zoomPageAlone(page: WebContents, factor: number): void {
  zoomedAlone.add(page);
  if (page.getZoomMode() !== "isolated") {
    page.setZoomMode("isolated");
  }
  page.setZoomFactor(factor);
}

/** Whether the agent's side zoomed a page on its own (`zoomPageAlone`). */
export function isZoomedAlone(page: WebContents): boolean {
  return zoomedAlone.has(page);
}

/**
 * Puts a page the agent's side zoomed on its own back on its site's zoom,
 * the one a person set for the site or 100%, remembering nothing for it.
 */
export function rejoinSiteZoom(page: WebContents): void {
  if (zoomedAlone.delete(page)) {
    page.setZoomFactor(rememberedSiteZoom(page.getURL()) ?? 1);
  }
}
