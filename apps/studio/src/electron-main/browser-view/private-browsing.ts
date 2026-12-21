import { net, session, type Session, type WebContents } from "electron";
import { parse } from "tldts";

import {
  hasPrivateSession,
  privatePartition,
} from "@/electron-main/lib/private-session";
import {
  appWindowIdOf,
  isPrivateAppWindow,
} from "@/electron-main/windows/app-window-ids";

/**
 * What tells private browsing apart: the private session's browser session
 * (`lib/private-session.ts`), and the app windows that are private windows.
 * A page is private when its contents runs in a private session; a request
 * from a window (the address field, a tile asking for a picture) is when the
 * window is private. Every recorder that keeps something asks one of these
 * before it writes (`docs/plans/private-window.md`, "Browsing").
 */
const privateSessions = new WeakSet<Session>();
/** The workspace's browser profile, once it is open. */
let profileSession: null | Session = null;

/** Notes the workspace's browser profile, as it is set up. */
export function noteProfileSession(browserSession: Session): void {
  profileSession = browserSession;
}

/**
 * Adds a word to the spelling dictionary from a page's menu: the
 * workspace's, from a private window too, as Chromium's Incognito writes to
 * the regular profile's, since a session in memory keeps no dictionary.
 */
export function addToDictionary(page: WebContents, word: string): void {
  const browserSession =
    isPrivateContents(page) && profileSession ? profileSession : page.session;
  browserSession.addWordToSpellCheckerDictionary(word);
}

/** Notes a session as a private session's, as it is set up. */
export function notePrivateSession(browserSession: Session): void {
  privateSessions.add(browserSession);
}

/** Whether `browserSession` is a private session's. */
export function isPrivateSession(browserSession: Session): boolean {
  return privateSessions.has(browserSession);
}

/** Whether a page runs in a private session. */
export function isPrivateContents(
  contents: null | undefined | WebContents,
): boolean {
  return (
    !!contents &&
    !contents.isDestroyed() &&
    privateSessions.has(contents.session)
  );
}

/**
 * Fetches for a window: over the private session for a private one, whose
 * cache is in memory, and over the app's own, whose cache is on disk, for any
 * other. A private window that outlived its session fetches nothing.
 */
export function windowFetch(
  isPrivate: boolean,
): (url: string, init?: RequestInit) => Promise<Response> {
  if (!isPrivate) {
    return (url, init) => net.fetch(url, init);
  }
  return async (url, init) => {
    if (!hasPrivateSession()) {
      throw new Error("The private session has ended");
    }
    return session.fromPartition(privatePartition()).fetch(url, init);
  };
}

/**
 * A site's host or origin as a log line names it: `private` for a private
 * page's, since the log outlives the private session and goes in reports.
 */
export function siteInLog(
  contents: null | undefined | WebContents,
  site: string,
): string {
  return isPrivateContents(contents) ? "private" : site;
}

/** Whether the app window with this web contents is a private window. */
export function isPrivateWindowContents(webContentsId: number): boolean {
  const windowId = appWindowIdOf(webContentsId);
  return windowId !== undefined && isPrivateAppWindow(windowId);
}

/**
 * The site an address is on, as third-party cookies are judged: its
 * registrable domain, or its host where it has none (an IP address,
 * `localhost`), and "" for an address with no host (`about:blank`, a file).
 */
function cookieSiteOf(url: string): string {
  const { domain, hostname } = parse(url);
  return domain ?? hostname ?? "";
}

/**
 * Whether a request in the private session goes without cookies, as
 * Chromium's Incognito blocks third-party cookies by default: one to a site
 * other than the site of the page in its tab. A page's own navigation is
 * first-party, whatever site it goes to. A request no page is known for (a
 * service worker's, or one before its page committed) is left alone, and so
 * is what a script in a cross-site frame reads from `document.cookie`.
 */
export function isThirdPartyRequest({
  pageSite,
  resourceType,
  url,
}: {
  pageSite: string | undefined;
  resourceType: string;
  url: string;
}): boolean {
  if (resourceType === "mainFrame" || pageSite === undefined) {
    return false;
  }
  return cookieSiteOf(url) !== pageSite;
}

/** `headers` without the named header, matched without regard to case. */
export function withoutHeader<Value>(
  headers: Record<string, Value>,
  name: string,
): Record<string, Value> {
  const lower = name.toLowerCase();
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== lower),
  );
}
