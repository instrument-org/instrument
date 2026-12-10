/**
 * The hosts a page from the page skill draws from: its web fonts and the
 * framework and icons it takes from jsDelivr. A page drawn in a live card
 * loads its styles and scripts from these and nothing else, so looking at a
 * folder is not a page's cue to call home.
 */
export const PAGE_HOSTS: ReadonlySet<string> = new Set([
  "cdn.jsdelivr.net",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
]);

/** A `<link>` or `<script>` tag, whole. */
const TAG = /<(link|script)\b[^>]*>/gi;

/**
 * A script the page draws without: one that loads on its own time (`async`,
 * `defer`), as the page skill's own `page.js` does.
 */
const LOADS_ON_ITS_OWN = /\s(?:async|defer)(?=[\s=>/])/i;

/** One attribute of a tag, its value quoted either way or bare. */
const ATTRIBUTE = /\b(href|rel|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

/**
 * Whether a style or script address is out of a card's reach: a site's own
 * path (`/w/load.php`), another host by the page's scheme
 * (`//upload.wikimedia.org`), or a web address off the page hosts. A
 * relative path, `data:` and `blob:` stay in reach.
 */
function isOutOfReach(address: string): boolean {
  const url = address.trim();
  if (url.startsWith("//")) {
    return !PAGE_HOSTS.has(url.slice(2).split(/[/?#]/)[0]?.toLowerCase() ?? "");
  }
  if (url.startsWith("/")) {
    return true;
  }
  if (!/^https?:\/\//i.test(url)) {
    return false;
  }
  try {
    return !PAGE_HOSTS.has(new URL(url).hostname);
  } catch {
    return true;
  }
}

/**
 * Whether a page draws as itself with only what it holds and the page hosts:
 * none of its stylesheets, or scripts it waits on, are on its own site or
 * another host. A page saved from the web fails, since its styles and scripts
 * are its site's; a page made on this computer passes, however it was made.
 * Images and scripts that load on their own time are not weighed, as a made
 * page may well show pictures from the web or add a script it can draw
 * without.
 */
export function pageStandsAlone(html: string): boolean {
  for (const tag of html.matchAll(TAG)) {
    const attributes = new Map<string, string>();
    for (const attribute of tag[0].matchAll(ATTRIBUTE)) {
      const name = attribute[1]?.toLowerCase();
      if (name !== undefined) {
        attributes.set(
          name,
          attribute[2] ?? attribute[3] ?? attribute[4] ?? "",
        );
      }
    }
    const address =
      tag[1]?.toLowerCase() === "script"
        ? LOADS_ON_ITS_OWN.test(tag[0])
          ? undefined
          : attributes.get("src")
        : /\bstylesheet\b/i.test(attributes.get("rel") ?? "")
          ? attributes.get("href")
          : undefined;
    if (address !== undefined && isOutOfReach(address)) {
      return false;
    }
  }
  return true;
}
