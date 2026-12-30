import {
  type AppListItem as App,
  type AppListItem,
  type AppList,
} from "@instrument-org/workspace/client";
import { rpcClient } from "@/client/rpc/client";
import { appTitle, ownWayId, splitWay } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

import { type AccountFace, accountName, isPlain } from "./account-mark";
import { keptApps } from "./kept-sidebar";
import { type SignInDestination } from "./use-sign-in-landing";

/**
 * The app a slug names, a command line that no list shows included, or the
 * one of its connections a further slug does (`asana.api`).
 */
export function findApp(list: AppList | undefined, slug: string) {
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
  app: AppListItem | undefined,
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
  /**
   * The account's words and mark, drawn on the app's icon: where the service
   * has several accounts here, or the person marked this one.
   */
  face?: AccountFace;
  /** Where the service's signed-in web app is, when the directory or the app says. */
  home?: string | undefined;
  icon?: string | undefined;
  /** Whether the account's mark was chosen rather than its default. */
  isMarkChosen?: boolean;
  /** Whether nobody has named the account while its service has another here, which its title says. */
  isUnnamed?: boolean;
  /** Whether the app is a server that runs on this computer rather than a service on the web. */
  local?: boolean;
  name: string;
  /** The service it is an account of, where the directory lists it. */
  service?: string | undefined;
  /** Whether other accounts of its service are here. */
  shared?: boolean;
  site: string | undefined;
  /**
   * What a tab or a list of pages calls it (`appTitle`): its name, with the
   * account added when the person named it or another app of the same service
   * is here, so two Gmails read apart.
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
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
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
    ...(apps.data?.apps ?? []).map(
      (app, _, all) =>
        [
          app.slug,
          {
            ...accountWords(app, all),
            home: app.home,
            icon: app.icon,
            isMarkChosen: app.look.isChosen,
            local: app.type === "mcp-local",
            name: app.name,
            service: app.service,
            site: app.site,
          },
        ] as const,
    ),
  ]);
}

/**
 * How an app's account shows beside its service's others: named and marked
 * where there are several here, or where the person did either themselves.
 * One whose account is not known yet has no mark: its letter would be the
 * service's own.
 */
export function accountWords(
  app: Pick<
    App,
    "account" | "look" | "name" | "neverConnected" | "service" | "slug"
  > &
    SetUpAs,
  all: readonly Pick<App, "neverConnected" | "service" | "slug">[],
): Pick<AppOfSlug, "face" | "isUnnamed" | "shared" | "title"> {
  const { look, name } = app;
  const account = accountName(app);
  const { isUnnamed, shared, title } = appTitle(
    {
      ...app,
      account,
      hasAccount: hasAccount(app),
      isNamedByPerson: look.name !== undefined,
    },
    all,
  );
  return {
    ...(!isPlain(look) &&
      ((shared && account !== undefined) || look.isChosen) && {
        face: { label: account ?? name, look },
      }),
    ...(isUnnamed && { isUnnamed }),
    shared,
    title,
  };
}

/** What of an app's setup says whether it has an account. */
type SetUpAs = { authKind?: string; type: App["type"] };

/** Whether an app is signed in to an account, on its site or by a sign-in or key (`hasOwnAccount` in main). */
function hasAccount({ authKind, type }: SetUpAs): boolean {
  return (
    type === "web" ||
    ((type === "api" || type === "mcp") && authKind !== "none")
  );
}

/** An app's title where a line says what happened to it, with no word of an account nobody has named. */
export function saidTitle(app: AppOfSlug): string {
  return app.isUnnamed ? app.name : (app.title ?? app.name);
}

/**
 * What to call an app an older record names, by its slug where the record
 * has one: as it is called today, as it was when it was removed, and
 * otherwise by the name in the record, without the number an earlier build
 * gave a second account's ("Gmail 2").
 */
export function useRecordedAppName(): (recorded: {
  name: string;
  slug?: string | undefined;
}) => string {
  const drawn = useAppsBySlug();
  const removed = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  ).data?.removed;
  const names = new Set([...drawn.values()].map(({ name }) => name));
  return ({ name, slug }) => {
    const was = slug === undefined ? undefined : removed?.[slug];
    if (was !== undefined) {
      return was;
    }
    const app = slug === undefined ? undefined : drawn.get(slug);
    if (app !== undefined) {
      return saidTitle(app);
    }
    const unnumbered = /^(.+) [1-9]\d*$/.exec(name)?.[1];
    return unnumbered !== undefined && !names.has(name) && names.has(unnumbered)
      ? unnumbered
      : name;
  };
}

/** Whether an account is one of several with a mark nobody has chosen, which connecting it offers to. */
function wantsMark(app: AppOfSlug | undefined): boolean {
  return app?.shared === true && app.isMarkChosen !== true;
}

/** What connecting an account beside its service's others offers: a name where it has none, else its mark. */
export function accountOffer(app: AppOfSlug | undefined): string | undefined {
  return app?.isUnnamed
    ? ADD_NAME_LABEL
    : wantsMark(app)
      ? "Edit account"
      : undefined;
}

/** Names an account nobody has, in the account's dialog. */
export const ADD_NAME_LABEL = "Add name";

/**
 * Whether words naming an app mean its service rather than the one account
 * its slug names: a service's first account has the service's own slug, so a
 * plain "Gmail" among several is all of them, or whichever fits.
 */
export function namesService(label: string, slug: string, app: AppOfSlug) {
  return app.shared === true && slug === app.service && label === app.name;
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
