import { useSyncExternalStore } from "react";

import {
  faviconUrlNow,
  subscribeToFaviconUrls,
} from "@/client/lib/favicon-url";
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
 * What each icon address is, by its bytes' digest, or by its site where it
 * could not be read (no icon, or a request that failed): such a site draws its
 * own stand-in, so it is one of a kind. Kept for the session, since an address
 * names its icon until the theme or the site's icon changes, which gives
 * another address.
 */
const identities = new Map<string, string>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

/**
 * The sites in `urls` grouped by identical icon, in order of first appearance.
 * A site whose icon is still being read is left out until it is known, so a
 * row never draws a run of copies that then folds into one.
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

/** Each site's icon identity, from the same position in `urls`; empty while it is read. */
function useIdentities(urls: readonly string[]): string[] {
  const known = useSyncExternalStore(subscribe, () =>
    urls.map((url) => identityOf(faviconUrlNow(url)) ?? "").join("\n"),
  );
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

function identityOf(address: string): string | undefined {
  const known = identities.get(address);
  if (known === undefined && !inFlight.has(address)) {
    inFlight.add(address);
    void readIdentity(address).then((identity) => {
      inFlight.delete(address);
      identities.set(address, identity);
      for (const listener of listeners) {
        listener();
      }
    });
  }
  return known;
}

/**
 * Reads the icon the `<img>` beside it draws. The main process answers both
 * from its copy on disk, so the second read costs a file read, not a request.
 */
async function readIdentity(address: string): Promise<string> {
  const ownSite = `site:${withoutWww(hostOf(new URL(address).pathname.slice(1)))}`;
  try {
    const response = await fetch(address);
    if (!response.ok) {
      return ownSite;
    }
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await response.arrayBuffer(),
    );
    return `icon:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return ownSite;
  }
}

function hostOf(url: string) {
  return URL.canParse(url) ? new URL(url).hostname : decodeURIComponent(url);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const unsubscribe = subscribeToFaviconUrls(listener);
  return () => {
    listeners.delete(listener);
    unsubscribe();
  };
}
