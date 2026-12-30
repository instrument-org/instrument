import { registrableDomainOf } from "@/shared/registrable-domain";

/** A site in a row of icons, drawn once however many of its addresses are there. */
export interface SiteInRow {
  /** Its registrable domain. */
  domain: string;
  /** Its hosts, in the row's order. */
  hosts: string[];
  /** The address its icon is drawn for: the first of them in the row. */
  url: string;
}

/**
 * The sites `urls` are on, in order of first appearance. A site is its
 * registrable domain, read from the address alone, so a row knows its icons
 * and their places before any image has loaded, and none of them moves as
 * the images arrive.
 */
export function groupBySite(urls: readonly string[]): SiteInRow[] {
  const sites = new Map<string, SiteInRow>();
  for (const url of urls) {
    const host = URL.canParse(url) ? new URL(url).hostname : url;
    const domain = registrableDomainOf(host);
    const site = sites.get(domain);
    if (!site) {
      sites.set(domain, { domain, hosts: [host], url });
    } else if (!site.hosts.includes(host)) {
      site.hosts.push(host);
    }
  }
  return [...sites.values()];
}
