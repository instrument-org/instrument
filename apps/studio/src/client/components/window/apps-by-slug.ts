import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { ownWayId, splitWay } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

import { keptApps } from "./kept-sidebar";
import { type SignInDestination } from "./use-sign-in-landing";

/**
 * The app a slug names, a command line that no list shows included, or the
 * one of its connections a further slug does (`asana.api`).
 */
export function findApp(
  list: RPCOutput["apps"]["list"] | undefined,
  slug: string,
) {
  const { app: base, way } = splitWay(slug);
  const app = [...(list?.apps ?? []), ...(list?.commandLines ?? [])].find(
    (each) => each.slug === base,
  );
  return way === undefined || (app && ownWayId(app) === way)
    ? app
    : app?.ways.find((each) => each.slug === slug);
}

/**
 * Where an app's own sign-in, or its service's plan's, goes unless the person
 * picks: this window's browser where the service's site was last seen signed
 * in on this computer, since the session there makes it the shorter way.
 * Otherwise the person's own browser, which is likelier to have a session and
 * has their passkeys, saved passwords and extensions.
 */
export function firstSignInDestination(
  app: RPCOutput["apps"]["list"]["apps"][number] | undefined,
): SignInDestination {
  const isSiteSignedIn =
    app?.type === "web"
      ? app.status === "connected"
      : app?.connection?.site?.state === "signed-in";
  return isSiteSignedIn ? "app" : "external";
}

/**
 * What a screen needs to draw an app it only has the slug of. The name of
 * one of an app's connections (`asana.api`), as a chat's commands use it,
 * finds the app, whether or not it still has that connection.
 */
export class AppsBySlug extends Map<string, AppOfSlug> {
  override get(slug: string) {
    return super.get(slug) ?? super.get(splitWay(slug).app);
  }
  override has(slug: string) {
    return super.has(slug) || super.has(splitWay(slug).app);
  }
}

export type AppOfSlug = {
  /** Where the service's signed-in web app is, when the directory or the app says. */
  home?: string | undefined;
  icon?: string | undefined;
  /** Whether the app is a server that runs on this computer rather than a service on the web. */
  local?: boolean;
  name: string;
  site: string | undefined;
  /**
   * What a tab or a list of pages calls it: its name, with the account added
   * when another app of the same service is here, so two Gmails read apart.
   */
  title?: string;
};

/**
 * Every app a screen can be at, by slug: the ones the workspace has, and the
 * directory's, since an app's page can be visited before it is set up. A
 * workspace app says its own name and site over the directory's. Until both
 * are read, the apps the window's tabs stand on are as it last had them.
 */
export function useAppsBySlug(): AppsBySlug {
  const apps = useQuery(rpcClient.apps.live.list.experimental_liveOptions());
  const catalog = useQuery(
    rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
  );
  return new AppsBySlug([
    ...(apps.data && catalog.data ? [] : keptApps()),
    ...(catalog.data ?? []).map(
      (entry) =>
        [
          entry.slug,
          {
            home: entry.home,
            icon: entry.icon,
            name: entry.name,
            site: `https://${entry.domain}`,
          },
        ] as const,
    ),
    ...(apps.data?.commandLines ?? []).map(
      ({ icon, name, site, slug }) => [slug, { icon, name, site }] as const,
    ),
    ...(apps.data?.apps ?? []).map((app, _, all) => {
      const shared =
        app.service !== undefined &&
        all.some(
          (other) => other.slug !== app.slug && other.service === app.service,
        );
      return [
        app.slug,
        {
          home: app.home,
          icon: app.icon,
          local: app.type === "mcp-local",
          name: app.name,
          site: app.site,
          title:
            shared && app.account ? `${app.name} · ${app.account}` : app.name,
        },
      ] as const;
    }),
  ]);
}

/**
 * Whether a host is the app's own site: its domain or a subdomain of it, or
 * the host of its web app, which can sit under another domain (Gmail's at
 * mail.google.com). Matching below the app's domain alone keeps docs.google.com
 * out of Google Calendar. An app that runs on this computer owns no site, even
 * where the directory names its maker's.
 */
export function isSiteOf(host: string, app: AppOfSlug | undefined) {
  if (!app || app.local || !app.site) {
    return false;
  }
  const domain = hostOf(app.site);
  return (
    host === domain ||
    host.endsWith(`.${domain}`) ||
    (app.home !== undefined && host === hostOf(app.home))
  );
}

/** A site as its name alone: the host, with the address's machinery left off. */
function hostOf(site: string) {
  return URL.canParse(site) ? new URL(site).host : site;
}
