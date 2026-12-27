import { recordPersonAction } from "@/electron-main/lib/actions";
import {
  browsingDataSummary,
  clearBrowsingData,
  deleteSiteData,
  siteDataOf,
} from "@/electron-main/browser-view/browsing-data";
import { registrableDomainOf } from "@/electron-main/browser-view/group-sites";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  againOnNextRun,
  hostClient,
} from "@/electron-main/lib/workspace-host-client";
import { z } from "zod";

import { base } from "../base";

/**
 * The in-app browser's cookies, site storage, and cache, for the dialog that
 * clears them: what there is, and clearing it. History is the history
 * store's, under its own route.
 */
const summary = base
  .output(
    z.object({ cacheBytes: z.number(), cookieSites: z.array(z.string()) }),
  )
  .handler(() => browsingDataSummary());

/**
 * Clears what was asked, and with the site data marks every app signed out
 * on its site, since that sign-in went with the cookies.
 */
const clear = base
  .input(z.object({ cache: z.boolean(), siteData: z.boolean() }))
  .handler(async ({ input }) => {
    await clearBrowsingData(input);
    const cleared = [
      ...(input.siteData ? ["Cookies and other site data"] : []),
      ...(input.cache ? ["Cached images and files"] : []),
    ];
    if (cleared.length > 0) {
      recordPersonAction({
        did: "cleared",
        kind: "change",
        name: cleared.join(", "),
        thing: "browsing data",
      });
    }
    if (input.siteData) {
      // The tabs' sessionStorage kept for their next pages would bring it back.
      await getBrowserViewManager().forgetSessionStorage();
      await signOutSitesOn(undefined);
    }
  });

/** The site a page is on and how many cookies the browser keeps for it, for the site card. */
const site = base
  .input(z.object({ url: z.string() }))
  .output(z.object({ cookies: z.number(), site: z.string() }).nullable())
  .handler(async ({ input }) => (await siteDataOf(input.url)) ?? null);

/**
 * Deletes the data the browser keeps for a page's site, from the site card,
 * and marks signed out every app the site signs in, since its sign-in there
 * went with the cookies.
 */
const deleteSite = base
  .input(z.object({ url: z.string() }))
  .handler(async ({ input }) => {
    const deleted = await deleteSiteData(input.url);
    if (deleted !== undefined) {
      // The tabs' sessionStorage kept for their next pages would bring it back.
      await getBrowserViewManager().forgetSessionStorage(
        (origin) =>
          registrableDomainOf(URL.parse(origin)?.hostname ?? "") === deleted,
      );
      recordPersonAction({
        did: "cleared",
        kind: "change",
        name: "Cookies and other site data",
        thing: "browsing data",
        to: deleted,
      });
      await signOutSitesOn(deleted);
    }
  });

/**
 * Has the workspace mark signed out every app `cleared`'s data signed in, or
 * every one where all sites' was cleared, and waits: the list the window
 * reads next says so. Between two runs of the workspace's process it is
 * marked in the next.
 */
function signOutSitesOn(cleared: string | undefined): Promise<void> {
  return againOnNextRun(() =>
    hostClient().internal.apps.markSignedOutOfSite({ site: cleared }),
  );
}

export const browsingData = { clear, deleteSite, site, summary };
