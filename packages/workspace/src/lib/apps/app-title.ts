import { splitWay } from "./app-ways";

/**
 * What an app is called wherever the person or the agent reads its name: its
 * service's name, and the account after it where that is what tells it from
 * another ("Mercury · Northwind"). The one place that is worked out, for the
 * window, the main process and the agent's text alike, so it reads nothing.
 */

/** What an account nobody has named goes by beside one that is. */
export const UNNAMED_ACCOUNT = "Unnamed account";

export interface TitledApp {
  /** The account's name: the person's own for it, else the one at the service. */
  account?: string | undefined;
  /** Whether it is signed in to an account at all, which a server on this computer mostly is not. */
  hasAccount: boolean;
  /** Whether the person named the account themselves. */
  isNamedByPerson: boolean;
  name: string;
  neverConnected?: boolean | undefined;
  /** The directory's service it is an account of. */
  service?: string | undefined;
  slug: string;
}

export interface AppTitle {
  /** Whether nobody has named it while its service has another account here. */
  isUnnamed: boolean;
  /** Whether other accounts of its service are here. */
  shared: boolean;
  title: string;
}

/** An app's title among `all` the apps here, itself included or not. */
export function appTitle(
  app: TitledApp,
  all: readonly Pick<TitledApp, "neverConnected" | "service" | "slug">[],
): AppTitle {
  const { account, name, service, slug } = app;
  const others =
    service === undefined
      ? []
      : all.filter(
          (other) =>
            other.service === service &&
            splitWay(other.slug).app !== splitWay(slug).app,
        );
  const shared = others.length > 0;
  // One still being added is nothing to tell this one from yet.
  const isUnnamed =
    account === undefined &&
    app.hasAccount &&
    others.some(({ neverConnected }) => neverConnected !== true);
  return {
    isUnnamed,
    shared,
    title:
      account !== undefined && (shared || app.isNamedByPerson)
        ? withAccount(name, account)
        : isUnnamed
          ? withAccount(name, UNNAMED_ACCOUNT)
          : name,
  };
}

export function withAccount(name: string, account: string): string {
  return `${name} · ${account}`;
}

/** An app on a sign-in card. */
export interface AskedApp {
  /** Whether it is one more account of a service that has one connected here, with nothing yet to say whose. */
  another?: true | undefined;
  name: string;
  slug: string;
  /** Its title (`appTitle`), where its account is known. */
  title?: string | undefined;
}

/**
 * What a card asks for, a phrase for each service in the card's order:
 * "Mercury · Northwind", "another Mercury account", "2 Gmail accounts". An
 * app and a further way of it are one.
 */
export function askedAppNames(apps: readonly AskedApp[]): string[] {
  const byName = new Map<string, Map<string, AskedApp>>();
  for (const app of apps) {
    const slug = splitWay(app.slug).app;
    const same = byName.get(app.name) ?? new Map<string, AskedApp>();
    if (!same.has(slug)) {
      same.set(slug, app);
    }
    byName.set(app.name, same);
  }
  return [...byName].map(([name, same]) => {
    const [only] = [...same.values()];
    return same.size > 1
      ? `${same.size} ${name} accounts`
      : (only?.title ?? (only?.another ? `another ${name} account` : name));
  });
}

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** The title of a card that asks for these apps: which, up to two services, and how many past that. */
export function connectAppsTitle(apps: readonly AskedApp[]): string {
  const names = askedAppNames(apps);
  const count = new Set(apps.map(({ slug }) => splitWay(slug).app)).size;
  return `Connect ${names.length <= 2 ? LIST.format(names) : `${count} apps`}`;
}

/** What an app's own row on a card of several is called, by itself and `apps`, all of the card's. */
export function askedAppRow(app: AskedApp, apps: readonly AskedApp[]): string {
  const { name, title } = app;
  if (title !== undefined) {
    return title;
  }
  const slugOf = ({ slug }: AskedApp) => splitWay(slug).app;
  const same = apps.filter((each) => each.name === name);
  const first = same.find((each) => each.title === undefined) ?? app;
  if (app.another || slugOf(first) !== slugOf(app)) {
    return `Another ${name} account`;
  }
  return same.some((each) => slugOf(each) !== slugOf(app))
    ? `${name} account`
    : name;
}
