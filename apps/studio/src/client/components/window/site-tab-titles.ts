import { withoutWww } from "@instrument-org/shared";
/** Where a site's name is joined to the page's in a title. */
const SEPARATORS = [": ", " - ", " – ", " — ", " | ", " · ", " • "];

type SiteTab = { key: string; title: string; url?: string | undefined };

/**
 * Site tabs' titles without the site's name when another tab of the site
 * says it too: `Amazon.com: Splenda` and `Amazon.com: Stevia` read `Splenda`
 * and `Stevia`, and `Cat - Wikipedia` and `Dog - Wikipedia` read `Cat` and
 * `Dog`, the site said once by the favicon beside each. The name is a title's
 * outermost part, cut at a separator: the last part, or the first where no
 * other tab ends the same way. Each tab is matched on that part alone, so one
 * tab's title changing, loading or closing leaves the others' as they were.
 * A tab alone on its site, a tab whose page another tab shows too, or one
 * whose title would be left empty keeps its title. Keyed as the tabs are.
 */
export function siteTabTitles(tabs: readonly SiteTab[]): Map<string, string> {
  const bySite = new Map<string, SiteTab[]>();
  for (const tab of tabs) {
    const site = siteOf(tab.url);
    // A tab still loading stands under its address, or under nothing, and
    // has no site name to share.
    if (site === undefined || isAddress(tab)) {
      continue;
    }
    bySite.set(site, [...(bySite.get(site) ?? []), tab]);
  }
  const titles = new Map<string, string>();
  for (const sameSite of bySite.values()) {
    for (const tab of sameSite) {
      const others = sameSite.filter((other) => other.title !== tab.title);
      const shortened =
        withoutShared(tab.title, others, "end") ??
        withoutShared(tab.title, others, "start");
      if (shortened !== undefined) {
        titles.set(tab.key, shortened);
      }
    }
  }
  return titles;
}

/** A title without its outermost part at one end, when another tab's title has that same part there. */
function withoutShared(
  title: string,
  others: SiteTab[],
  from: "end" | "start",
): string | undefined {
  const part = outerPart(title, from);
  if (
    part === undefined ||
    !others.some((other) => outerPart(other.title, from) === part)
  ) {
    return;
  }
  const rest = (
    from === "start" ? title.slice(part.length) : title.slice(0, -part.length)
  ).trim();
  return rest === "" ? undefined : rest;
}

/** A title's first (or last) part, separator included, or nothing for a title in one part. */
function outerPart(title: string, from: "end" | "start"): string | undefined {
  let cut: { index: number; separator: string } | undefined;
  for (const separator of SEPARATORS) {
    const index =
      from === "start"
        ? title.indexOf(separator)
        : title.lastIndexOf(separator);
    if (
      index !== -1 &&
      (cut === undefined ||
        (from === "start" ? index < cut.index : index > cut.index))
    ) {
      cut = { index, separator };
    }
  }
  if (cut === undefined) {
    return;
  }
  return from === "start"
    ? title.slice(0, cut.index + cut.separator.length)
    : title.slice(cut.index);
}

/** Whether a tab's title is only its address, the way a page is named before it says. */
function isAddress(tab: { title: string; url?: string | undefined }) {
  const title = tab.title.trim();
  if (title === "" || tab.url === undefined) {
    return true;
  }
  const bare = tab.url.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "");
  return title === tab.url || bare.startsWith(title.replace(/\/$/, ""));
}

/** The host a page is on, without the `www.` most sites answer to either way. */
function siteOf(url: string | undefined): string | undefined {
  if (url === undefined) {
    return;
  }
  try {
    const { host, protocol } = new URL(url);
    return /^https?:$/.test(protocol) ? withoutWww(host) : undefined;
  } catch {
    return;
  }
}
