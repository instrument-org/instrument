import { withoutWww, APP_PROTOCOL } from "@instrument-org/shared";
import { useSyncExternalStore } from "react";

import { isPrivateWindow } from "@/shared/window-api";

/**
 * A favicon for any URL, as the app keeps it: the icon that page named on its
 * last visit here, as Chromium draws a bookmark's, else its site's, which the
 * main process answers from a copy on disk, fetched once per site and theme
 * from the icon service (see `electron-main/lib/site-icons.ts` and
 * `page-icons.ts`).
 *
 * The page's address goes to the main process alone, which looks it up in
 * the history on this computer. Only the host is ever sent to the icon
 * service: a link a model quoted or a person pasted carries document ids,
 * ticket numbers, search terms, and signed parameters, and none of those
 * should travel to draw a twelve-pixel image.
 *
 * A source that is not a parseable URL is passed through as it was written, so
 * the caller's own handling of a malformed href is what decides.
 */
export function getFaviconUrl(
  url: string,
  retry = 0,
  theme: SiteIconTheme = themeNow(),
): string {
  const page = /^https?:/i.test(url) && URL.canParse(url) ? url : undefined;
  const src = `${APP_PROTOCOL}://site-icon/${encodeURIComponent(hostOf(url))}?theme=${theme}${page === undefined ? "" : `&page=${encodeURIComponent(page)}`}${privateParam()}`;
  // The main process reads the host and theme alone, so the count only changes
  // the address the page sees, not what it is answered with.
  return retry > 0 ? `${src}&retry=${retry}` : src;
}

/**
 * The address of a site's mark in a theme: its logo alone on a transparent
 * ground, which the icon service cuts out where it can. One it could not
 * answers 404, and the site's icon is drawn instead.
 */
export function siteMarkUrl(url: string, theme: SiteIconTheme): string {
  return `${APP_PROTOCOL}://site-icon/${encodeURIComponent(hostOf(url))}?theme=${theme}&variant=mark${privateParam()}`;
}

/**
 * The address of a site's icon as the icon service has it, never a page's:
 * often a larger copy than the one a page names. One it has none for
 * answers 404.
 */
export function siteServedIconUrl(url: string, theme: SiteIconTheme): string {
  return `${APP_PROTOCOL}://site-icon/${encodeURIComponent(hostOf(url))}?theme=${theme}&variant=served${privateParam()}`;
}

/**
 * The address to draw the icon a page named for itself from, as main fetches
 * it for the page it is on: the web is not the renderer's to load images
 * from. A browser tab draws this ahead of its site's icon, as Chromium does.
 */
export function pageIconUrl(iconUrl: string, pageUrl: string): string {
  return `${APP_PROTOCOL}://page-icon/?${new URLSearchParams({ icon: iconUrl, page: pageUrl })}${privateParam()}`;
}

/**
 * What a private window adds to an icon's address, so main reads the kept
 * copies and keeps nothing of what the window asked about.
 */
function privateParam(): string {
  return isPrivateWindow() ? "&private" : "";
}

/** The theme a site's icon is drawn for: the one on screen, or one fixed by what it sits on. */
export type SiteIconTheme = "dark" | "light";

/**
 * The address to draw a site's icon from, redrawing its reader when the theme
 * changes or the site is given another icon. `theme` fixes the theme for an
 * icon whose ground keeps one color in both, as a white plate does.
 */
export function useFaviconUrl(url: string, theme?: SiteIconTheme): string {
  return useSyncExternalStore(subscribeToAddress, () =>
    faviconUrlNow(url, theme),
  );
}

/** The address a site's icon is drawn from right now, as `useFaviconUrl` reads it. */
export function faviconUrlNow(url: string, theme?: SiteIconTheme): string {
  return getFaviconUrl(
    url,
    retries.get(withoutWww(hostOf(url))) ?? 0,
    theme ?? themeNow(),
  );
}

/** Calls the listener whenever an address `faviconUrlNow` gives may have changed: the theme, or a site given another icon. */
export function subscribeToFaviconUrls(listener: () => void) {
  return subscribeToAddress(listener);
}

/**
 * Hosts whose icon did not load this session, so a row drawn again draws its
 * stand-in at once rather than holding an empty slot until the answer repeats.
 * Kept in memory only: the main process holds what is known about a site, and
 * a failure here may have been the network rather than the site.
 *
 * Observable, because the answer changes under rows already on screen: a chat
 * names a site before anything is kept for it, its first lookup fails, and a
 * moment later the page opened in a browser tab hands over its own icon. A row
 * that read the set once would go on hiding that icon until the app reloads.
 * Replaced rather than mutated, so a snapshot's identity says it changed.
 */
let iconlessThisSession: ReadonlySet<string> = new Set<string>();

/** How many times each site (`withoutWww` of its host) has been given another icon, so the address asked for next is one the page has not already drawn or seen fail. */
const retries = new Map<string, number>();

const listeners = new Set<() => void>();

/** A site given another icon, or one after failing, so every row drawing it asks again. */
export function siteIconChanged(url: string) {
  const site = withoutWww(hostOf(url));
  retries.set(site, (retries.get(site) ?? 0) + 1);
  iconlessThisSession = new Set(
    [...iconlessThisSession].filter((entry) => withoutWww(entry) !== site),
  );
  notify();
}

/** The host a site's icon is kept under, for checking a site against `useIconlessHosts`. */
export function iconHostOf(url: string) {
  return hostOf(url);
}

export function markIconlessThisSession(url: string) {
  const host = hostOf(url);
  if (iconlessThisSession.has(host)) {
    return;
  }
  iconlessThisSession = new Set([...iconlessThisSession, host]);
  notify();
}

/** Every host found iconless this session, redrawing its reader as the set changes. */
export function useIconlessHosts(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => iconlessThisSession);
}

/** Whether the site was found iconless this session, redrawing its reader when that changes. */
export function useIsIconlessThisSession(url: string): boolean {
  return useSyncExternalStore(subscribe, () =>
    iconlessThisSession.has(hostOf(url)),
  );
}

function hostOf(url: string) {
  return URL.canParse(url) ? new URL(url).hostname : url;
}

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The theme on screen, redrawing its reader when it changes. */
export function useScreenTheme(): SiteIconTheme {
  return useSyncExternalStore(subscribeToAddress, themeNow);
}

/** The theme on screen, as the class the app sets on the page's root. */
function themeNow(): SiteIconTheme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | undefined;

function subscribeToAddress(listener: () => void) {
  const unsubscribe = subscribe(listener);
  themeListeners.add(listener);
  if (!themeObserver) {
    themeObserver = new MutationObserver(() => {
      for (const changed of themeListeners) {
        changed();
      }
    });
    themeObserver.observe(document.documentElement, {
      attributeFilter: ["class"],
    });
  }
  return () => {
    unsubscribe();
    themeListeners.delete(listener);
    if (themeListeners.size === 0) {
      themeObserver?.disconnect();
      themeObserver = undefined;
    }
  };
}
