import { useEffect, useSyncExternalStore } from "react";

import {
  faviconUrlNow,
  subscribeToFaviconUrls,
} from "@/client/lib/favicon-url";
import {
  askIconLook,
  iconLookNow,
  subscribeToIconLooks,
} from "@/client/lib/icon-looks";
import { withoutWww } from "@instrument-org/shared";

/**
 * Sites drawn in one row of icons, with those whose icons are the same image
 * drawn once. Copies of one site under many names (the mirrors a search turns
 * up) would otherwise fill a row with one icon over and over.
 */
export interface SameIconSites {
  /** The site the icon is drawn for: the first of them in the row. */
  url: string;
  /** Every host the icon stands for, in the row's order. */
  hosts: string[];
}

/**
 * The sites in `urls` grouped by identical icon, in order of first appearance.
 * A site whose icon the main process has not answered for yet is left out
 * until it has, so a row never draws a run of copies that then folds into
 * one. A site's icon seen in an earlier launch is known before the row is
 * first drawn (`loadIconLooks`).
 */
export function useSameIconSites(urls: readonly string[]): SameIconSites[] {
  return groupSites(urls, useIdentities(urls));
}

/** `useSameIconSites`, and how many of the sites it leaves out as not known yet. */
export function useSiteIcons(urls: readonly string[]): {
  icons: SameIconSites[];
  unread: number;
} {
  const identityList = useIdentities(urls);
  return {
    icons: groupSites(urls, identityList),
    unread: urls.filter((_, index) => !identityList[index]).length,
  };
}

/**
 * Each site's icon identity, from the same position in `urls`; empty until
 * the main process has answered for its icon.
 */
function useIdentities(urls: readonly string[]): string[] {
  const known = useSyncExternalStore(subscribe, () =>
    urls.map((url) => identityOf(faviconUrlNow(url)) ?? "").join("\n"),
  );
  // The theme is in the address, so a site is asked for again in another.
  const addresses = useSyncExternalStore(subscribe, () =>
    urls.map((url) => faviconUrlNow(url)).join("\n"),
  );
  useEffect(() => {
    for (const address of addresses === "" ? [] : addresses.split("\n")) {
      askIconLook(address);
    }
  }, [addresses]);
  return known.split("\n");
}

/**
 * The sites grouped by identity, each identity from the same position in
 * `identities`; an empty identity is one not known yet, and is left out.
 */
export function groupSites(
  urls: readonly string[],
  identityList: readonly string[],
): SameIconSites[] {
  const groups = new Map<string, SameIconSites>();
  for (const [index, url] of urls.entries()) {
    const identity = identityList[index];
    if (!identity) {
      continue;
    }
    const host = hostOf(url);
    const group = groups.get(identity);
    if (!group) {
      groups.set(identity, { hosts: [host], url });
    } else if (!group.hosts.includes(host)) {
      group.hosts.push(host);
    }
  }
  return [...groups.values()];
}

/**
 * What the icon at `address` is: its bytes' digest, as the main process read
 * them, or its site where there is none (no icon, or one it could not
 * fetch), since such a site draws its own stand-in and is one of a kind.
 */
function identityOf(address: string): string | undefined {
  const look = iconLookNow(address);
  if (!look) {
    return undefined;
  }
  return look.digest === undefined
    ? `site:${withoutWww(hostOf(new URL(address).pathname.slice(1)))}`
    : `icon:${look.digest}`;
}

function hostOf(url: string) {
  return URL.canParse(url) ? new URL(url).hostname : decodeURIComponent(url);
}

function subscribe(listener: () => void) {
  const unsubscribeLooks = subscribeToIconLooks(listener);
  const unsubscribeUrls = subscribeToFaviconUrls(listener);
  return () => {
    unsubscribeLooks();
    unsubscribeUrls();
  };
}
