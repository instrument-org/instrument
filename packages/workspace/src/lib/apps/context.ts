import { APP_NAME } from "@instrument-org/shared";

import { instructionsInContext } from "../instructions-in-context";
import {
  APP_COMMAND,
  GOOGLE_ACCOUNTS_HERE,
  WEB_ACCOUNT_NOT_NAMED,
} from "../../model-text/commands/app-command";
import { getWorkspaceConfig } from "../workspace-config";
import {
  catalogEntryCli,
  catalogEntryExtension,
  catalogEntryForApp,
  getAppCatalog,
  isWebsiteEntry,
} from "./catalog";
import {
  type AppConnection,
  describeConnection,
  isConnected,
} from "./connection";
import { connectedElsewhere } from "./elsewhere";
import { connectionsAsMacosSays } from "./mac-app";
import { signsInDirectly, siteOfSignIn } from "./site";
import { installedAppsHereAmong } from "./step-probes";
import { grokPlanSignedIn, isXApp } from "./x-site";
import { TOOL_NAMES } from "../../tools/name";
import {
  type AppInfo,
  listApps,
  listServicesToSetUp,
  readAppGuide,
} from "./store";

/**
 * What the chat is told about apps when its session starts: the apps
 * the workspace has and where each stands, the services the directory
 * reaches directly, so a request naming one needs no lookup, how many
 * websites it lists besides, and the
 * instructions of every app that is connected and every web app. What changes after this
 * arrives as app events on later turns; `instrument app list` is the ground truth.
 */
export async function buildAppsContextText(): Promise<string> {
  const { apps: config } = getWorkspaceConfig();
  const { apps, invalid } = await listApps();
  const connections = await connectionsAsMacosSays(
    apps,
    await config.connections.list(),
  );
  const elsewhere = await connectedElsewhere(apps);
  const googleAccounts = googleAccountsHere(apps, connections);

  const rows = apps.map(
    (app) =>
      `- ${app.slug} (${app.name}${app.manifest.account ? `, signed in as ${app.manifest.account}` : ""}, ${app.manifest.type === "web" ? `web at ${app.manifest.url}` : app.manifest.type === "cli" ? `the \`${app.manifest.command}\` command on this computer` : app.manifest.type}${isXApp(app.manifest) ? `, with ${APP_NAME}'s X tools: \`${APP_COMMAND.name} tools ${app.slug}\`` : ""}${accountUnnamed(app, connections[app.slug]) ? ", account not named" : ""}${googleAccountsClause(app, googleAccounts)}): ${appStanding(app, connections[app.slug], { nextSteps: false })}${standingElsewhere(app, connections, elsewhere)}`,
  );
  for (const entry of invalid) {
    rows.push(`- ${entry.slug}: broken manifest, ${entry.message}`);
  }
  // Said once under the list, however many web apps it marks.
  const webUnnamed = apps.some(
    (app) =>
      app.manifest.type === "web" && accountUnnamed(app, connections[app.slug]),
  );
  const googleListed = apps.some(
    (app) => googleAccountsClause(app, googleAccounts) !== "",
  );
  // Websites are counted, since naming hundreds of them in every chat buys
  // one lookup each. A password manager goes unnamed: it is the user's
  // extension in the browser, with nothing for a chat to set up.
  const catalog = getAppCatalog();
  const known = catalog
    .filter(
      (entry) =>
        !isWebsiteEntry(entry) && catalogEntryExtension(entry) === undefined,
    )
    .map((entry) => entry.slug)
    .join(", ");
  const websites = catalog.filter(isWebsiteEntry).length;

  const standing = await Promise.all(
    apps
      // A web app is worked on its site whether or not this computer has
      // seen it signed in, so its guide counts either way.
      .filter(
        (app) =>
          app.manifest.type === "web" ||
          isConnected(connections[app.slug], app.manifestHash),
      )
      .map(appInstructionsText),
  );

  const installed = await installedNotConnected(apps);
  const toSetUp = toSetUpText(await listServicesToSetUp());

  const lines = [
    rows.length > 0
      ? `Apps in this workspace, by the id the \`${APP_COMMAND.name}\` command names each by (\`${APP_COMMAND.name} list\` for the current standing):\n${rows.join("\n")}${webUnnamed ? `\n${WEB_ACCOUNT_NOT_NAMED}` : ""}${googleListed ? `\n${GOOGLE_ACCOUNTS_HERE}` : ""}`
      : `No apps are connected yet. An app is a service you reach with the \`${APP_COMMAND.name}\` command once it is set up with it.`,
    `The directory (\`${APP_COMMAND.name} catalog <words>\`) knows these services and how they are reached: ${known}.${websites > 0 ? ` It also lists ${websites} websites people sign in to, such as stores, banks, airlines and streaming services. When a request is about the user's own account on a site (their orders, bills, bookings, or history there), look the site up by name with \`${APP_COMMAND.name} catalog <name>\`: its row sets it up as an app worked in the browser.` : ""}${xSearchHint(apps)}`,
    ...(installed.length > 0
      ? [
          `Installed on this computer and not connected: ${installed.map((entry) => `${entry.name} (${entry.slug})`).join(", ")}. The directory reaches each through the app itself. For work in one, look it up (\`${APP_COMMAND.name} catalog <id>\`) and connect it before looking for its files on disk.`,
        ]
      : []),
    ...(toSetUp === undefined ? [] : [toSetUp]),
  ];

  return [lines.join("\n"), ...standing.filter((text) => text !== undefined)]
    .join("\n\n")
    .trimEnd();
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
 * A connected app nobody has named, which the first chat to use it names: a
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
    (app.manifest.type === "web" ||
      ((app.manifest.type === "mcp" || app.manifest.type === "api") &&
        app.manifest.auth.kind !== "none")) &&
    app.manifest.account === undefined &&
    connection?.account === undefined &&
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
      const account = app.manifest.account ?? connections[app.slug]?.account;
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
 * accounts here and the app may open any of them: which they are, and, for
 * a site whose address picks none (no `accountHome`), that it opens as
 * whichever its menu last picked.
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
  return `, the user's Google accounts here: ${accounts.join(", ")}${entry.accountHome === undefined ? ", its address picks no account" : ""}`;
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
    : ` Searching X and reading its threads is ${APP_NAME}'s own, on the user's Grok plan: set up \`${entry.slug}\` from the directory, then \`${APP_COMMAND.name} tools ${entry.slug}\`.`;
}

/**
 * One connected app's instructions, its guide, inlined by the same rule as a
 * project's: the whole of them up to the budget, and past it what fits with
 * the command that prints the rest. Nothing for an app with no guide.
 */
async function appInstructionsText(app: AppInfo): Promise<string | undefined> {
  const instructions = instructionsInContext({
    file: `\`${APP_COMMAND.name} guide ${app.slug}\``,
    instructions: (await readAppGuide(app.slug)) ?? undefined,
  });
  return instructions === undefined
    ? undefined
    : `The instructions for "${app.name}" (${app.slug}), its guide:\n<app_instructions>\n${instructions}\n</app_instructions>`;
}

/**
 * Where an app stands on this computer, as a listing says it: its
 * connection, and for an X app, the Grok plan its search runs on beside its
 * site's sign-in.
 */
export function appStanding(
  app: AppInfo,
  connection: AppConnection | undefined,
  {
    nextSteps = true,
    noSignInAt,
  }: { nextSteps?: boolean; noSignInAt?: string } = {},
): string {
  const { manifest } = app;
  const standing = describeConnection(connection, app.manifestHash, {
    direct: signsInDirectly(manifest),
    nextSteps,
    noSignInAt,
    site: siteOfSignIn(app),
    web: manifest.type === "web",
  });
  if (!isXApp(manifest) || manifest.type !== "web") {
    return standing;
  }
  const plan = grokPlanSignedIn()
    ? "signed in"
    : "not signed in on this computer";
  return `search through the Grok plan (${plan}) · ${new URL(manifest.url).host} ${standing}`;
}

/** Where an app not connected here is connected on another computer, as the end of its line. */
export function standingElsewhere(
  app: AppInfo,
  connections: Record<string, AppConnection>,
  elsewhere: Map<string, string>,
): string {
  const clause = elsewhere.get(app.slug);
  return clause === undefined ||
    isConnected(connections[app.slug], app.manifestHash)
    ? ""
    : `; ${clause}`;
}
