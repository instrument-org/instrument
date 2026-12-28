import { type WorkspaceAppsConfig } from "../../types";
import { APP_NAME } from "@instrument-org/shared";

import {
  accountCalled,
  APP_COMMAND,
  cloudFoldersHere,
  googleAccountsHere as googleAccountsLine,
  READ_THE_GUIDE_FIRST,
  WEB_ACCOUNT_NOT_NAMED,
  WEB_APPS_UNCHECKED,
} from "../../model-text/commands/app-command";
import { cloudFolders } from "../permissions/cloud-folders";
import { shellPath } from "../workspace-fs-layout";
import { accountHere, accountLabel } from "./account";
import { accountLooks } from "./account-look";
import {
  catalogEntryCli,
  catalogEntryExtension,
  catalogEntryForApp,
  getAppCatalog,
  isOfferedOn,
  isWebsiteEntry,
} from "./catalog";
import {
  type AppConnection,
  describeConnection,
  isConnected,
  webSignInUnchecked,
} from "./connection";
import { connectedElsewhere } from "./elsewhere";
import { connectionsAsMacosSays } from "./mac-app";
import { serviceNamesAccount } from "./service-siblings";
import { signsInDirectly, siteOfSignIn } from "./site";
import { installedAppsHereAmong } from "./step-probes";
import { grokPlanSignedIn, isXApp } from "./x-site";
import { TOOL_NAMES } from "../../tools/name";
import {
  DIFFERENT_ACCOUNTS,
  severalStandings,
} from "../../model-text/commands/app-ways-model-text";
import { ownWayId, reachWord, splitWay } from "./app-ways";
import {
  type AppInfo,
  listApps,
  listServicesToSetUp,
  waysByApp,
  withWays,
} from "./store";
import { type ModelAccess } from "../model-access/model-access";

/**
 * What the chat is told about apps when its session starts: the apps
 * the workspace has and where each stands, how many services and websites
 * the directory lists and when to look one up there, and that an app's guide
 * is read before the app is first used. A guide is read on demand rather than
 * inlined, as a skill is loaded: a workspace with dozens of apps would
 * otherwise send every guide on every request. What changes after this arrives
 * as app events on later turns; `instrument app list` is the ground truth.
 */
export async function buildAppsContextText({
  apps,
  models,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  models: Pick<ModelAccess, "getAIProviderConfigs">;
}): Promise<string> {
  const { apps: present, invalid } = await listApps();
  const everyWay = await withWays(present);
  const connections = await connectionsAsMacosSays(
    everyWay,
    await apps.connections.list(),
  );
  const elsewhere = await connectedElsewhere(present);
  const googleAccounts = googleAccountsHere(everyWay, connections);
  const waysOf = waysByApp(everyWay);
  const looks = await accountLooks(apps, present);

  const rows = present.map((app) => {
    const ways = waysOf.get(app.slug) ?? [];
    // With further ways, each connection says what it is on and as whom.
    const account =
      ways.length > 0 ? undefined : accountNote(app, connections[app.slug]);
    const reach =
      ways.length > 0
        ? ""
        : `, ${app.manifest.type === "web" ? `web at ${app.manifest.url}` : app.manifest.type === "cli" ? commandHere(app.manifest.command) : app.manifest.type}`;
    const called = looks.get(app.slug)?.name;
    return `- ${app.slug} (${app.name}${reach}${called === undefined ? "" : `, ${accountCalled(called)}`}${isXApp(app.manifest) ? `, with ${APP_NAME}'s X tools: \`${APP_COMMAND.name} tools ${app.slug}\`` : ""}${account === undefined ? "" : `, ${account}`}${googleAccountsClause(app, googleAccounts)}): ${standingWithWays(app, { connections, elsewhere, models, nextSteps: false, ways })}`;
  });
  for (const entry of invalid) {
    rows.push(`- ${entry.slug}: broken manifest, ${entry.message}`);
  }
  // Said once under the list, however many web apps it marks.
  const webUnnamed = present.some(
    (app) =>
      app.manifest.type === "web" && accountUnnamed(app, connections[app.slug]),
  );
  const googleListed = present.some(
    (app) => googleAccountsClause(app, googleAccounts) !== "",
  );
  // What a web app not checked here may mean, said once for every row
  // marked so.
  const webUnchecked = present.some(
    (app) =>
      app.manifest.type === "web" && webSignInUnchecked(connections[app.slug]),
  );
  // Services and websites are counted, since naming hundreds of them in every
  // chat buys one lookup each. A password manager is left out: it is the user's
  // extension in the browser, with nothing for a chat to set up.
  const catalog = getAppCatalog();
  const directServices = catalog.filter(
    (entry) =>
      !isWebsiteEntry(entry) &&
      catalogEntryExtension(entry) === undefined &&
      isOfferedOn(entry),
  ).length;
  const websites = catalog.filter(isWebsiteEntry).length;

  const services = new Map(
    present.map((app) => [
      catalogEntryForApp(app.slug, app.manifest)?.slug,
      app.slug,
    ]),
  );
  const folders = (await cloudFolders()).flatMap(({ level, path, service }) => {
    const app = services.get(service);
    return level === "allow" && app !== undefined
      ? [{ app, path: shellPath(path) }]
      : [];
  });

  const installed = await installedNotConnected(present);
  const toSetUp = toSetUpText(await listServicesToSetUp());

  const lines = [
    rows.length > 0
      ? `Apps in this workspace, by the id the \`${APP_COMMAND.name}\` command names each by (\`${APP_COMMAND.name} list\` for the current standing):\n${rows.join("\n")}\n${READ_THE_GUIDE_FIRST}${webUnchecked ? `\n${WEB_APPS_UNCHECKED}` : ""}${webUnnamed ? `\n${WEB_ACCOUNT_NOT_NAMED}` : ""}${googleListed ? `\n${googleAccountsLine(googleAccounts)}` : ""}${folders.length > 0 ? `\n${cloudFoldersHere(folders)}` : ""}`
      : `No apps are connected yet. An app is a service you reach with the \`${APP_COMMAND.name}\` command once it is set up with it.`,
    `The directory (\`${APP_COMMAND.name} catalog <words>\`) knows ${directServices} services (mail, calendars, tasks, notes, files, CRM, code, analytics, support and more) and how each is reached. When a request names a service or needs one that is not connected, look it up by name there before saying it cannot be reached.${websites > 0 ? ` It also lists ${websites} websites people sign in to, such as stores, banks, airlines and streaming services. When a request is about the user's own account on a site (their orders, bills, bookings, or history there), look the site up by name with \`${APP_COMMAND.name} catalog <name>\`: its row sets it up as an app worked in the browser.` : ""}${xSearchHint(present)}`,
    ...(installed.length > 0
      ? [
          `Installed on this computer and not connected: ${installed.map((entry) => `${entry.name} (${entry.slug})`).join(", ")}. The directory reaches each through the app itself. For work in one, look it up (\`${APP_COMMAND.name} catalog <id>\`) and connect it before looking for its files on disk.`,
        ]
      : []),
    ...(toSetUp === undefined ? [] : [toSetUp]),
  ];

  return lines.join("\n").trimEnd();
}

/**
 * The services the user picked to set up on this computer and has not
 * connected (`listServicesToSetUp`), by the directory's name and slug, so
 * "set up my apps" needs no names: how to connect them on one card, and
 * the browser extensions among them, which no chat sets up. Nothing when
 * there are none.
 */
function toSetUpText(services: string[]): string | undefined {
  if (services.length === 0) {
    return undefined;
  }
  const catalog = getAppCatalog();
  const entries = services.map((slug) => {
    const entry = catalog.find((each) => each.slug === slug);
    return {
      extension:
        entry !== undefined && catalogEntryExtension(entry) !== undefined,
      name: entry?.name ?? slug,
      slug,
    };
  });
  const extensions = entries.filter((entry) => entry.extension);
  const named = entries
    .map(
      (entry) =>
        `${entry.name} (${entry.slug}${entry.extension ? ", a browser extension" : ""})`,
    )
    .join(", ");
  return [
    `The user picked these to set up on this computer, not connected yet: ${named}. When they ask to set up their apps, these are the ones. Set each up from the directory, then open the site of every web app among them in a tab (one tab, visiting each in turn), and only then call ${TOOL_NAMES.connectApp} once, covering every app, with those whose site loaded signed in in \`signedIn\`.`,
    ...(extensions.length > 0
      ? [
          `No chat sets up a browser extension: in your first reply, name each and link its page, where the user adds it (${extensions.map((entry) => `\`[${entry.name}](instrument://app/${entry.slug})\``).join(", ")}).`,
        ]
      : []),
  ].join(" ");
}

/**
 * The directory's services reached by a command of an app installed on this
 * computer, with no app set up for them yet: what a request naming one
 * should connect rather than hunt for on disk.
 */
async function installedNotConnected(apps: AppInfo[]) {
  const candidates = getAppCatalog().filter(
    (entry) =>
      catalogEntryCli(entry) !== undefined &&
      (entry.macBundleIds?.length ?? 0) > 0 &&
      !apps.some(
        (app) =>
          catalogEntryForApp(app.slug, app.manifest)?.slug === entry.slug,
      ),
  );
  const installed = await installedAppsHereAmong(
    candidates.flatMap((entry) => entry.macBundleIds ?? []),
  );
  return candidates.filter((entry) =>
    entry.macBundleIds?.some((id) => installed?.has(id)),
  );
}

/**
 * What a row says of an account its standing does not name (`accountHere`):
 * that a connected app's is not named on this computer, and the last name it
 * had, which another computer or an earlier sign-in may have left.
 */
export function accountNote(
  app: AppInfo,
  connection: AppConnection | undefined,
): string | undefined {
  const isSaid =
    accountHere(app, connection) !== undefined &&
    isConnected(connection, app.manifestHash);
  if (isSaid) {
    return undefined;
  }
  const last = accountLabel(app, connection);
  if (!accountUnnamed(app, connection)) {
    return last === undefined ? undefined : `named ${last}`;
  }
  return last === undefined
    ? "account not named"
    : `account not named on this computer, last named ${last}`;
}

/**
 * A connected app nobody has named on this computer, which the first chat to use it names: a
 * hosted one (MCP or API) behind a sign-in or key by asking the service, and
 * a web app only from a page that shows the account, since naming one can
 * move it to that account's address. A local app is left out, since it
 * mostly reaches whatever this computer has.
 */
export function accountUnnamed(
  app: AppInfo,
  connection: AppConnection | undefined,
): boolean {
  return (
    (app.manifest.type === "web" || serviceNamesAccount(app.manifest)) &&
    accountHere(app, connection) === undefined &&
    isConnected(connection, app.manifestHash)
  );
}

/**
 * The Google accounts the user's apps here are named with, when there are
 * two or more: an app of Google's may then be signed in as any of them. One
 * account alone goes unsaid, so a person with one asks nothing.
 */
function googleAccountsHere(
  apps: AppInfo[],
  connections: Record<string, AppConnection>,
): string[] {
  const accounts = new Set(
    apps.flatMap((app) => {
      const account = accountLabel(app, connections[app.slug]);
      return account !== undefined &&
        catalogEntryForApp(app.slug, app.manifest)?.family === "google"
        ? [account]
        : [];
    }),
  );
  return accounts.size > 1 ? [...accounts] : [];
}

/**
 * The end of a Google web app's row when the user has several Google
 * accounts here and the app may open any of them: that mark, the accounts
 * themselves named once under the list, and, for a site whose address picks
 * none (no `accountHome`), that it opens as whichever its menu last picked.
 */
function googleAccountsClause(app: AppInfo, accounts: string[]): string {
  if (accounts.length === 0 || app.manifest.type !== "web") {
    return "";
  }
  const entry = catalogEntryForApp(app.slug, app.manifest);
  // A named app at its account's own address opens that account, so its
  // row needs nothing more.
  if (
    entry?.family !== "google" ||
    (app.manifest.account !== undefined && entry.accountHome !== undefined)
  ) {
    return "";
  }
  return `, any Google account here${entry.accountHome === undefined ? ", its address picks no account" : ""}`;
}

/**
 * With no X app here, the agent learns X's search is reachable at all only
 * from this: set one up from the directory, whose entry it names.
 */
function xSearchHint(apps: AppInfo[]): string {
  if (apps.some((app) => isXApp(app.manifest))) {
    return "";
  }
  const entry = getAppCatalog().find(
    (each) =>
      each.home !== undefined && isXApp({ type: "web", url: each.home }),
  );
  return entry === undefined
    ? ""
    : ` Searching X and reading its threads is ${APP_NAME}'s own, on the user's Grok subscription: set up \`${entry.slug}\` from the directory, then \`${APP_COMMAND.name} tools ${entry.slug}\`.`;
}

/**
 * Where an app stands on this computer, as a listing says it: its
 * connection, and for an X app, the Grok plan its search runs on beside its
 * site's sign-in.
 */
function appStanding(
  app: AppInfo,
  connection: AppConnection | undefined,
  {
    models,
    nextSteps = true,
    noSignInAt,
  }: {
    models: Pick<ModelAccess, "getAIProviderConfigs">;
    nextSteps?: boolean;
    noSignInAt?: string;
  },
): string {
  const { manifest } = app;
  const standing = describeConnection(connection, app.manifestHash, {
    account: accountHere(app, connection),
    direct: signsInDirectly(manifest),
    nextSteps,
    noSignInAt,
    // A further way's site is its app's, whose own standing says it.
    site: splitWay(app.slug).way === undefined ? siteOfSignIn(app) : undefined,
    web: manifest.type === "web",
  });
  if (!isXApp(manifest) || manifest.type !== "web") {
    return standing;
  }
  const plan = grokPlanSignedIn(models)
    ? "signed in"
    : "not signed in on this computer";
  return `search through the Grok subscription (${plan}) · ${new URL(manifest.url).host} ${standing}`;
}

/**
 * Where an app stands, as a listing says it: its own standing, or, where it
 * has further ways, what each of its connections is on, how it stands and
 * whom it is signed in as, so one that works is never hidden by one that
 * does not.
 */
export function standingWithWays(
  app: AppInfo,
  {
    connections,
    elsewhere,
    models,
    nextSteps = true,
    noSignInAt,
    ways,
  }: {
    connections: Record<string, AppConnection>;
    elsewhere: Map<string, string>;
    models: Pick<ModelAccess, "getAIProviderConfigs">;
    nextSteps?: boolean;
    noSignInAt?: string;
    ways: readonly AppInfo[];
  },
): string {
  const standing = appStanding(app, connections[app.slug], {
    models,
    nextSteps,
    noSignInAt,
  });
  if (ways.length === 0) {
    const clause = connectedOnAnother(app, connections, elsewhere);
    return clause === undefined ? standing : `${standing}; ${clause}`;
  }
  const several = severalStandings(
    [app, ...ways].map((each) => ({
      reach: reachOf(each, { named: nextSteps }),
      said: [
        each === app
          ? standing
          : appStanding(each, connections[each.slug], { models, nextSteps }),
        accountNote(each, connections[each.slug]),
        connectedOnAnother(each, connections, elsewhere),
      ].filter((words) => words !== undefined),
    })),
  );
  return accountsDiffer([app, ...ways], connections)
    ? `${several}; ${DIFFERENT_ACCOUNTS}`
    : several;
}

/**
 * What one of an app's several connections is on. A further way says its
 * name where `named`, for a list whose next steps go by it, and wherever its
 * id is not what it is on.
 */
function reachOf(
  { manifest, slug }: AppInfo,
  { named }: { named: boolean },
): string {
  const { way } = splitWay(slug);
  const name =
    way === undefined || (!named && way === ownWayId(manifest))
      ? ""
      : ` (${slug})`;
  switch (manifest.type) {
    case "cli": {
      return commandHere(manifest.command);
    }
    case "web": {
      return `site at ${manifest.url}`;
    }
    default: {
      return `${reachWord(manifest)}${name}`;
    }
  }
}

function commandHere(command: string): string {
  return `the \`${command}\` command on this computer`;
}

/**
 * Whether two of an app's connections here are signed in as different
 * accounts. An email and a name of another kind can be the same account's,
 * so only two emails, or two that are neither, are compared.
 */
export function accountsDiffer(
  app: readonly AppInfo[],
  connections: Record<string, AppConnection>,
): boolean {
  const accounts = app.flatMap((each) => {
    const connection = connections[each.slug];
    const account = isConnected(connection, each.manifestHash)
      ? accountHere(each, connection)
      : undefined;
    return account === undefined ? [] : [account.trim().toLowerCase()];
  });
  const emails = new Set(accounts.filter((account) => account.includes("@")));
  const names = new Set(accounts.filter((account) => !account.includes("@")));
  return emails.size > 1 || names.size > 1;
}

/** Where an app, or a further way of one, not connected here is connected on another computer. */
function connectedOnAnother(
  { manifestHash, slug }: AppInfo,
  connections: Record<string, AppConnection>,
  elsewhere: Map<string, string>,
): string | undefined {
  return isConnected(connections[slug], manifestHash)
    ? undefined
    : elsewhere.get(slug);
}
