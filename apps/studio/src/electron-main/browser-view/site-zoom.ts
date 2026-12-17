import { getSiteZoomsStore } from "@/electron-main/stores/workspace/site-zooms";
import { type WebContents } from "electron";

import { isPrivateContents } from "./private-browsing";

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
  if (Math.abs(factor - 1) < SAME_ZOOM) {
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
 * Zooms a page for the person, which zooms every page on its site and is
 * remembered for the site, outside a private window. A page an agent's side zoomed on its own
 * (`isolated`) rejoins its site first. A page that zooms itself (`manual`:
 * Chromium's PDF viewer, which scales the document to its own fit) is told
 * the zoom and keeps it to itself, as Chrome keeps a PDF's zoom out of its
 * site's.
 */
export function zoomPageForPerson(page: WebContents, factor: number): void {
  const mode = page.getZoomMode();
  if (mode === "isolated") {
    page.setZoomMode("default");
  }
  page.setZoomFactor(factor);
  // A private window's page zooms its site for the private session alone,
  // as Chromium keeps a session in memory's zoom.
  if ((mode === "default" || mode === "isolated") && !isPrivateContents(page)) {
    rememberSiteZoom(page.getURL(), factor);
  }
}

/**
 * Gives a page that just committed the zoom remembered for its site; true
 * when that changed its zoom. Chromium keeps a site's zoom for the run, so
 * this matters for a site's first page of a launch. A page zoomed on its own
 * keeps its zoom.
 */
export function applySiteZoom(page: WebContents, url: string): boolean {
  if (page.getZoomMode() !== "default") {
    return false;
  }
  const factor = rememberedSiteZoom(url);
  if (
    factor === undefined ||
    Math.abs(page.getZoomFactor() - factor) < SAME_ZOOM
  ) {
    return false;
  }
  page.setZoomFactor(factor);
  return true;
}

/**
 * Puts a page the agent's side zoomed on its own back on its site's zoom,
 * the one a person set for the site or 100%, remembering nothing for it. Set
 * while still isolated, since leaving isolated mode for a site with no zoom
 * of its own makes the page's zoom the site's, which would reach the site's
 * other pages.
 */
export function rejoinSiteZoom(page: WebContents): void {
  if (page.getZoomMode() !== "isolated") {
    return;
  }
  page.setZoomFactor(rememberedSiteZoom(page.getURL()) ?? 1);
  page.setZoomMode("default");
}
