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

/**
 * The first `shown` icons of `useSameIconSites`, and how many sites past them
 * a count after them stands for (`iconRow`).
 */
export function useIconRow(
  urls: readonly string[],
  shown: number,
): { icons: SameIconSites[]; more: number } {
  return iconRow(urls, useIdentities(urls), shown);
}

/**
 * Each site's icon identity, from the same position in `urls`; empty until
 * the main process has answered for its icon.
 */
function useIdentities(urls: readonly string[]): string[] {
  const known = useSyncExternalStore(subscribe, () =>
    urls.map((url) => identityOf(faviconUrlNow(url)) ?? "").join("\n"),
  );
  useEffect(() => {
    for (const url of urls) {
      askIconLook(faviconUrlNow(url));
    }
  }, [urls]);
  return known.split("\n");
}

/**
 * The first `shown` icons of `groupSites`, and the hosts past them as one
 * count. The count waits until every site's icon is known: a site still
 * being read may fold into an icon already drawn, and counting each as it is
 * read would tick the number up on screen as a row is opened.
 */
export function iconRow(
  urls: readonly string[],
  identityList: readonly string[],
  shown: number,
): { icons: SameIconSites[]; more: number } {
  const groups = groupSites(urls, identityList);
  const isEveryIconKnown = urls.every((_, index) => identityList[index]);
  const more = isEveryIconKnown
    ? groups.slice(shown).reduce((sum, group) => sum + group.hosts.length, 0)
    : 0;
  return { icons: groups.slice(0, shown), more };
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
