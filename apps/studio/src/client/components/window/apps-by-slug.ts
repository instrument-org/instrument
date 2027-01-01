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
  /** Other names it goes by, as the directory lists them: "twitter" for X. */
  aliases?: readonly string[] | undefined;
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
  return appsBySlugOf(apps.data, catalog.data);
}

type CatalogMarks =
  Awaited<
    ReturnType<typeof rpcClient.apps.live.catalogMarks.call>
  > extends AsyncIterable<infer Marks>
    ? Marks
    : never;

/** The map last built from both answers, which every component reading them shares. */
let lastBuilt:
  | undefined
  | { apps: AppList; bySlug: AppsBySlug; catalog: CatalogMarks };

function appsBySlugOf(
  apps: AppList | undefined,
  catalog: CatalogMarks | undefined,
): AppsBySlug {
  if (lastBuilt && lastBuilt.apps === apps && lastBuilt.catalog === catalog) {
    return lastBuilt.bySlug;
  }
  const bySlug = new AppsBySlug([
    ...(apps && catalog ? [] : keptApps()),
    ...(catalog ?? []).map(
      (entry) =>
        [
          entry.slug,
          {
            aliases: entry.aliases,
            home: entry.home,
            icon: entry.icon,
            name: entry.name,
            site: `https://${entry.domain}`,
          },
        ] as const,
    ),
    ...(apps?.commandLines ?? []).map(
      ({ icon, name, site, slug }) => [slug, { icon, name, site }] as const,
    ),
    ...(apps?.apps ?? []).map(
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
  if (apps && catalog) {
    lastBuilt = { apps, bySlug, catalog };
  }
  return bySlug;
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

/**
 * Whether an app has an account to name and mark: one worked on its site,
 * or one of a service with accounts. One the directory does not list goes by
 * its own setup, which takes a sign-in or a key or has none.
 */
export function canEditAccount(
  app: SetUpAs,
  entry: undefined | { hasAccounts: boolean },
): boolean {
  if (app.type === "web") {
    return true;
  }
  return entry === undefined
    ? app.type !== "cli" && app.authKind !== "none"
    : entry.hasAccounts;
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

// A workspace or channel an agent writes after an app's name: "Slack (Acme)",
// "Slack, #general".
const AFTER_NAME = /\s*[(,].*$/;

/**
 * The app words name, by its own name or another it goes by. Any other word
 * beside the name makes it another thing's ("Square Enix"), which has no app
 * here.
 */
export function appNamed(
  words: string | undefined,
  apps: AppsBySlug,
): AppOfSlug | undefined {
  const whole = words?.trim().toLowerCase();
  if (!whole) {
    return undefined;
  }
  const all = [...apps.values()];
  for (const name of new Set([whole, whole.replace(AFTER_NAME, "")])) {
    const app =
      all.find((each) => each.name.toLowerCase() === name) ??
      all.find((each) =>
        each.aliases?.some((alias) => alias.toLowerCase() === name),
      );
    if (app) {
      return app;
    }
  }
  return undefined;
}

type AppAtSite = { app: AppOfSlug; order: number; slug: string };

/** The app `firstAtSite` picks at each domain, and at each web app's host. */
type AppsBySite = {
  byDomain: Map<string, AppAtSite>;
  byHome: Map<string, AppAtSite>;
};

/** Each map of apps by site, built the first time a host is looked up in it. */
const bySiteOf = new WeakMap<AppsBySlug, AppsBySite>();

/**
 * The app a host is a site of (`isSiteOf`). Where several are, the one whose
 * own site the host is, then one with its web app there, then the one at the
 * nearest domain above, so docs.google.com is Google Docs before it is Google
 * Sheets or anything on google.com. Reads each app's address once however many
 * hosts are looked up.
 */
export function appOfHost(
  host: string,
  appsBySlug: AppsBySlug,
): { app: AppOfSlug; slug: string } | undefined {
  let bySite = bySiteOf.get(appsBySlug);
  if (!bySite) {
    bySite = appsBySite(appsBySlug);
    bySiteOf.set(appsBySlug, bySite);
  }
  const { byDomain, byHome } = bySite;
  let found = byDomain.get(host) ?? byHome.get(host);
  // Each domain the host is under, the nearest first.
  for (
    let dot = host.indexOf(".");
    !found && dot !== -1;
    dot = host.indexOf(".", dot + 1)
  ) {
    found = byDomain.get(host.slice(dot + 1));
  }
  return found;
}

function appsBySite(appsBySlug: AppsBySlug): AppsBySite {
  const byDomain = new Map<string, AppAtSite>();
  const byHome = new Map<string, AppAtSite>();
  let order = 0;
  for (const [slug, app] of appsBySlug) {
    const at = { app, order, slug };
    order += 1;
    if (app.local || !app.site) {
      continue;
    }
    const domain = hostOf(app.site);
    byDomain.set(domain, firstAtSite(byDomain.get(domain), at) ?? at);
    if (app.home !== undefined) {
      const home = hostOf(app.home);
      byHome.set(home, firstAtSite(byHome.get(home), at) ?? at);
    }
  }
  return { byDomain, byHome };
}

/** Of two apps a host is a site of, the one with the longer site, and with sites as long the earlier in the map. */
function firstAtSite(a: AppAtSite | undefined, b: AppAtSite | undefined) {
  if (!a || !b) {
    return a ?? b;
  }
  const longer = (b.app.site?.length ?? 0) - (a.app.site?.length ?? 0);
  return (longer === 0 ? a.order - b.order : longer) <= 0 ? a : b;
}

/** A site as its name alone: the host, with the address's machinery left off. */
function hostOf(site: string) {
  return URL.canParse(site) ? new URL(site).host : site;
}
