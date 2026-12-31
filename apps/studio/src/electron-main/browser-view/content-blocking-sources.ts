/**
 * Where the ad-blocking engine's lists and scripts are published. It loads
 * under plain node, for `scripts/update-content-blocking-scripts.ts`.
 */

const UBLOCK_ORIGIN =
  "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/";

/**
 * With `UBLOCK_LISTS`, Ghostery's ads-and-tracking set, fetched from where
 * each list is published rather than from the engine's mirror of them, which
 * updates only when that repository's bot lands a commit and drops uBlock
 * Origin's newer yearly lists.
 */
export const FILTER_LISTS = [
  "https://easylist.to/easylist/easylist.txt",
  "https://easylist.to/easylist/easyprivacy.txt",
  "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext",
];

/**
 * uBlock Origin's lists, the only ones whose rules may run its trusted
 * scripts. The main one pulls in the yearly ones with `!#include`, which
 * `fetchList` follows.
 */
export const UBLOCK_LISTS = [
  "filters.txt",
  "badware.txt",
  "privacy.txt",
  "quick-fixes.txt",
  "unbreak.txt",
].map((name) => `${UBLOCK_ORIGIN}${name}`);

/** The folder uBlock Origin's scripts are in, in the download mirror and in `licenses/`. */
export const SCRIPTS_FOLDER = "ublock-origin-scripts";

/** Where Ghostery's repository has them. */
export const GHOSTERY_SCRIPTS_PATH =
  "packages/adblocker/assets/ublock-origin/resources.json";

/** uBlock Origin's scripts as Ghostery's repository has them at `commit`. */
export function ghosteryScriptsUrl(commit: string): string {
  return `https://raw.githubusercontent.com/ghostery/adblocker/${commit}/${GHOSTERY_SCRIPTS_PATH}`;
}

type Fetch = (url: string) => Promise<Response>;

/** The lists at `urls`, fetched with `fetch`, as one text. */
export async function fetchLists(
  urls: string[],
  fetch: Fetch,
): Promise<string> {
  const lists = await Promise.all(
    urls.map((url) => fetchList(url, fetch, new Set())),
  );
  return lists.join("\n");
}

/**
 * A list's text with each `!#include` replaced by the list it names, which
 * sits beside it. `seen` keeps a list that includes itself from looping.
 */
async function fetchList(
  url: string,
  fetch: Fetch,
  seen: Set<string>,
): Promise<string> {
  if (seen.has(url)) {
    return "";
  }
  seen.add(url);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} fetching ${url}`);
  }
  const lines = (await response.text()).split("\n");
  const expanded = await Promise.all(
    lines.map(async (line) => {
      const included = /^!#include (\S+)/.exec(line)?.[1];
      return included
        ? fetchList(new URL(included, url).href, fetch, seen)
        : line;
    }),
  );
  return expanded.join("\n");
}
