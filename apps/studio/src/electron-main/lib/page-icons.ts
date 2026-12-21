import { getHistoryStore } from "@/electron-main/browser-view/history-store";

import { type Deps, pageIconFor, type SiteIcon } from "./site-icons";

/**
 * The icons pages named for themselves, kept with history as Chromium keeps
 * them in its favicon store: each page's row names the icon its last visit
 * here announced, and the history keeps that icon's picture. A place that
 * names a page without having it open (a bookmark, a link in a reply) draws
 * the page's own icon from here ahead of its site's, so a Notion page with an
 * icon of its own wears it rather than Notion's.
 */

/**
 * The icon the page at `pageUrl` named on its last visit here, where it is
 * on `host`: its kept picture, else taken once from the address it named and
 * kept, unless `deps` is read-only. None for a page never visited here, or one whose icon can't be had.
 */
export async function recordedPageIcon(
  { host, pageUrl }: { host: string; pageUrl: string },
  deps: Deps,
): Promise<SiteIcon | undefined> {
  if (URL.parse(pageUrl)?.hostname !== host) {
    return undefined;
  }
  const recorded = historyPageIcon(pageUrl);
  if (!recorded) {
    return undefined;
  }
  if (recorded.icon) {
    return recorded.icon;
  }
  const icon = await iconAt(recorded.iconUrl, pageUrl, deps);
  if (icon && !deps.readOnly) {
    keepPageIcon(recorded.iconUrl, icon, deps.now());
  }
  return icon;
}

/**
 * Keeps the picture of the icon the page at `pageUrl` last named, told when a
 * browser tab's page names its icons. Answers whether it is an icon not kept
 * before, so every place drawing a page of that site draws again.
 */
export async function rememberRecordedPageIcon(
  pageUrl: string,
  deps: Deps,
): Promise<boolean> {
  const recorded = historyPageIcon(pageUrl);
  if (!recorded || recorded.icon) {
    return false;
  }
  const icon = await iconAt(recorded.iconUrl, pageUrl, deps);
  return icon ? keepPageIcon(recorded.iconUrl, icon, deps.now()) : false;
}

/**
 * Keeps the picture of an icon a page named, where a page in history names
 * it; answers whether it was not kept before. Nothing is kept before the
 * workspace's history opens.
 */
export function keepPageIcon(
  iconUrl: string,
  icon: SiteIcon,
  at: number,
): boolean {
  try {
    return getHistoryStore().keepIcon(iconUrl, icon, at);
  } catch {
    return false;
  }
}

function historyPageIcon(pageUrl: string) {
  try {
    return getHistoryStore().pageIcon(pageUrl);
  } catch {
    return undefined;
  }
}

/** The picture at an icon's address: decoded from a `data:` one, fetched from the web for the page otherwise. */
async function iconAt(
  iconUrl: string,
  pageUrl: string,
  deps: Deps,
): Promise<SiteIcon | undefined> {
  return iconUrl.startsWith("data:")
    ? dataIcon(iconUrl)
    : await pageIconFor({ iconUrl, pageUrl }, deps);
}

/** An image a `data:` address carries, base64 or percent-encoded. */
function dataIcon(iconUrl: string): SiteIcon | undefined {
  const match = /^data:(image\/[\w.+-]+)((?:;[^,]*)?),(.*)$/s.exec(iconUrl);
  if (!match) {
    return undefined;
  }
  const [, type = "", parameters = "", data = ""] = match;
  try {
    const bytes = parameters.split(";").includes("base64")
      ? Buffer.from(data, "base64")
      : Buffer.from(decodeURIComponent(data));
    return bytes.length > 0 ? { bytes, type } : undefined;
  } catch {
    return undefined;
  }
}
