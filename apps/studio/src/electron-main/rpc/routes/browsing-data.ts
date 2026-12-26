import { recordPersonAction } from "@/electron-main/lib/actions";
import {
  browsingDataSummary,
  clearBrowsingData,
  deleteSiteData,
  siteDataOf,
} from "@/electron-main/browser-view/browsing-data";
import { registrableDomainOf } from "@/electron-main/browser-view/group-sites";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import {
  appHomeFor,
  catalogEntryForApp,
} from "@instrument-org/workspace/electron";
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
 * Marks signed out each connected web app whose site, sign-in page or
 * recorded sign-in cookies are on `deletedSite`, or every one when the data
 * of all sites was cleared. An app that connects directly and was seen
 * signed in on its site has only that site seen signed out. A further way
 * of an app has no site of its own, so its connection stands.
 */
async function signOutSitesOn(deletedSite: string | undefined) {
  const { appConnections, apps: hostApps, appStore } = hostClient().internal;
  const { apps } = await appStore.listApps();
  for (const { manifest, manifestHash, slug } of apps) {
    const connection = await appStore.readConnection({ slug });
    const isWeb = manifest.type === "web";
    if (
      connection === undefined ||
      (isWeb
        ? connection.status !== "connected"
        : connection.site?.state !== "signed-in")
    ) {
      continue;
    }
    const entry = catalogEntryForApp(slug, manifest);
    const addresses = [
      appHomeFor(slug, manifest),
      isWeb ? manifest.signIn : undefined,
      entry?.home,
      entry?.signIn,
      entry?.domain === undefined ? undefined : `https://${entry.domain}`,
    ];
    const sites = new Set([
      ...addresses.flatMap((address) => {
        const host =
          address === undefined ? undefined : URL.parse(address)?.hostname;
        return host ? [registrableDomainOf(host)] : [];
      }),
      // Of a web app's sign-in, which these cookies are; a direct one's says
      // nothing of its site.
      ...(isWeb ? (connection.signInCookieSites ?? []) : []).map((cookieSite) =>
        registrableDomainOf(cookieSite.site),
      ),
    ]);
    if (deletedSite !== undefined && !sites.has(deletedSite)) {
      continue;
    }
    if (isWeb) {
      await appConnections.recordConnection({
        patch: {
          site: { at: Date.now(), by: "person", state: "signed-out" },
          status: "needs-sign-in",
        },
        slug,
      });
    } else {
      await hostApps.recordSiteSeen({
        seen: { by: "person", manifest, manifestHash, state: "signed-out" },
        slug,
      });
    }
  }
}

export const browsingData = { clear, deleteSite, site, summary };
