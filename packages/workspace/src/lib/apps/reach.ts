import { type WorkspaceAppsConfig } from "../../types";
import {
  apiNotAdded,
  apiReference,
  type AskStep,
  type Missing,
  missingInTask,
  nameOne,
  type NextStep,
  notSetUp,
  notSetUpByName,
  otherWaysText,
  type Reached,
  reachRefusal,
  type SiteToTry,
  type UserGives,
  type WorkingConnection,
} from "../../model-text/commands/app-ways-model-text";
import { ownWayId, reachWord, splitWay, waySlug } from "./app-ways";
import {
  type AppCatalogEntry,
  type CatalogApi,
  catalogApi,
  catalogApiAt,
  catalogEntryForApp,
  catalogKeyHelp,
  getAppCatalog,
} from "./catalog";
import { isLoopbackHost } from "./app-address";
import { type AppConnection, isConnected } from "./connection";
import { keyOrigins } from "./credential-origin";
import { type AppManifest } from "./manifest";
import { otherAppsOfService } from "./service-siblings";
import { listedWay } from "./catalog-setups";
import { directorySetsUp, isUnconnected, siteSetup } from "./set-up";
import { webInsteadUrl } from "./site";
import { type AppInfo, loadApp, readAppGuide, withWays } from "./store";
import { catalogKeyPlacement } from "./way-in";
import { guideToWrite } from "./way-reference";

/**
 * Which of an app's connections a call goes by, and what it is told where
 * none can take it: the one place both are decided, for the chat and its
 * tasks alike.
 */

type Role = "chat" | "task";

/** An app, its connections (its own setup first) and where each stands here. */
interface Standing {
  app: AppInfo;
  connections: readonly AppInfo[];
  records: Record<string, AppConnection>;
}

async function standingOf(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  app: AppInfo,
): Promise<Standing> {
  const [connections, records] = await Promise.all([
    withWays([app]),
    apps.connections.list(),
  ]);
  return { app, connections, records };
}

/**
 * The connection a call by an app's name goes by, connected, or why there is
 * none and what would give it one. A name of its own (`acme.eu`) is that
 * connection; the app's name goes by its own setup, else the one named for
 * what is reached for, else the only one there is. A request to a full
 * address goes by the one whose key goes there.
 */
export async function reachFor(
  apps: WorkspaceAppsConfig,
  name: string,
  reach: Reached,
  { role, url }: { role: Role; url?: string },
): Promise<AppInfo | { refused: string }> {
  const { app: base, way } = splitWay(name);
  const loaded = await loadApp(base);
  if (loaded.isErr()) {
    const { message, reason } = loaded.error;
    return {
      refused:
        reason === "not-found"
          ? ((await notSetUpHere(base, role)) ??
            (role === "task" ? missingInTask(message, base) : message))
          : message,
    };
  }
  const standing = await standingOf(apps, loaded.value);
  const suiting = standing.connections.filter(
    ({ manifest }) => ownWayId(manifest) === reach,
  );
  const asked =
    way === undefined
      ? await goesBy(apps, suiting, reach, url)
      : suiting.find((each) => isNamed(each, name));
  if (asked !== undefined && isWorking(standing, asked)) {
    return asked;
  }
  const working = suiting.filter((each) => isWorking(standing, each));
  if (way !== undefined && asked === undefined) {
    const named = standing.connections.find((each) => isNamed(each, name));
    const is = named && ownWayId(named.manifest);
    // The name of the kind reached for is one to add, where it has none.
    const isKind = way === reach;
    return {
      refused: await refusal(apps, standing, {
        asked: isKind || working.length > 0 ? [] : suiting,
        missing:
          is !== undefined
            ? { is, kind: "other-kind", slug: name }
            : isKind && suiting.length === 0
              ? { kind: "none", reach }
              : { kind: "unknown", slug: name },
        reach,
        role,
        toAdd:
          isKind || suiting.length === 0
            ? stepToAdd(standing, reach)
            : undefined,
      }),
    };
  }
  if (asked === undefined && suiting.length > 1) {
    return {
      refused:
        working.length === 0
          ? await refusal(apps, standing, {
              asked: suiting,
              missing: { kind: "none", reach },
              reach,
              role,
            })
          : nameOne(
              base,
              reach,
              working.map(({ slug }) => slug),
            ),
    };
  }
  const askedWay = asked && splitWay(asked.slug).way;
  return {
    refused: await refusal(apps, standing, {
      asked: asked ? [asked] : [],
      missing:
        asked === undefined || askedWay === undefined || askedWay === reach
          ? { kind: "none", reach }
          : { kind: "not-connected", slug: asked.slug },
      reach,
      role,
      toAdd: asked === undefined ? stepToAdd(standing, reach) : undefined,
    }),
  };
}

/** What a call is told of a connection that stopped working while it ran: as `reachFor` would tell the next one. */
export async function reachLost(
  apps: WorkspaceAppsConfig,
  app: AppInfo,
  role: Role,
): Promise<string> {
  const reach = ownWayId(app.manifest) ?? "tools";
  const again = await reachFor(apps, app.slug, reach, { role });
  return "refused" in again ? again.refused : "";
}

function isWorking({ records }: Standing, each: AppInfo): boolean {
  return isConnected(records[each.slug], each.manifestHash);
}

/** Whether a dotted name is this connection's, its app's own setup by what it is on included. */
function isNamed({ manifest, slug }: AppInfo, name: string): boolean {
  const own = ownWayId(manifest);
  return (
    slug === name ||
    (own !== undefined &&
      splitWay(slug).way === undefined &&
      waySlug(slug, own) === name)
  );
}

/** Of an app's connections of one kind, the one its bare name goes by. */
async function goesBy(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  suiting: readonly AppInfo[],
  reach: Reached,
  url: string | undefined,
): Promise<AppInfo | undefined> {
  const [only, ...more] = suiting;
  const usual =
    suiting.find(({ slug }) => splitWay(slug).way === undefined) ??
    suiting.find(({ slug }) => splitWay(slug).way === reach) ??
    (more.length === 0 ? only : undefined);
  const origin = url === undefined ? undefined : URL.parse(url)?.origin;
  if (origin !== undefined) {
    const inOrder = [
      ...(usual === undefined ? [] : [usual]),
      ...suiting.filter((each) => each !== usual),
    ];
    for (const each of inOrder) {
      if (
        each.manifest.type === "api" &&
        (await keyOrigins(apps, each.slug, each.manifest)).includes(origin)
      ) {
        return each;
      }
    }
  }
  return usual;
}

/** The name a connection is used by: its app's where that goes by it. */
function usedAs({ manifest, slug }: AppInfo): string {
  const { app, way } = splitWay(slug);
  return way === ownWayId(manifest) ? app : slug;
}

function workingConnection(each: AppInfo): WorkingConnection {
  const { manifest } = each;
  switch (manifest.type) {
    case "cli": {
      return { command: manifest.command, reach: "command" };
    }
    case "web": {
      return { reach: "site", url: manifest.url };
    }
    case "api": {
      return { reach: "api", slug: usedAs(each) };
    }
    case "mcp":
    case "mcp-local": {
      return { reach: "tools", slug: usedAs(each) };
    }
  }
}

/** The service's site, where a tab can do what no connection here does. */
function siteToTry({ app, records }: Standing): SiteToTry | undefined {
  const url =
    app.manifest.type === "web"
      ? app.manifest.url
      : webInsteadUrl(app.slug, app.manifest);
  return url === undefined
    ? undefined
    : { seen: records[app.slug]?.site?.state, url };
}

async function refusal(
  apps: Pick<WorkspaceAppsConfig, "connections" | "oauth">,
  standing: Standing,
  {
    asked,
    missing,
    reach,
    role,
    toAdd,
  }: {
    /** What the call goes by: more than one where the app has several and goes by none. */
    asked: readonly AppInfo[];
    missing: Missing;
    reach: Reached;
    role: Role;
    /** What would give the app what it has none of. */
    toAdd?: NextStep | undefined;
  },
): Promise<string> {
  const { app, connections, records } = standing;
  const working = connections.filter((each) => isWorking(standing, each));
  const [only] = asked.length === 1 ? asked : [];
  const steps =
    toAdd === undefined
      ? await stepsFor(apps, standing, asked)
      : [{ next: toAdd, to: `its ${reach === "api" ? "API" : "tools"}` }];
  // What an app is set up on is its site's own row where that is a site.
  if (
    steps.length === 0 &&
    working.length === 0 &&
    !asked.includes(app) &&
    app.manifest.type !== "web"
  ) {
    steps.push(...(await stepsFor(apps, standing, [app])));
  }
  return reachRefusal({
    app: app.slug,
    connected: working.map(workingConnection),
    missing,
    role,
    site:
      app.manifest.type === "web" && working.includes(app)
        ? undefined
        : siteToTry(standing),
    steps,
    // Of what the name stands for, so of nothing where it stands for none.
    why:
      only && (missing.kind === "none" || missing.kind === "not-connected")
        ? whyNot(records[only.slug])
        : undefined,
  });
}

/** What would connect each of an app's connections, where anything would. */
async function stepsFor(
  apps: Pick<WorkspaceAppsConfig, "connections" | "oauth">,
  { records }: Standing,
  each: readonly AppInfo[],
): Promise<{ next: NextStep; to: string }[]> {
  const steps = await Promise.all(
    each.map(async (one) => {
      const next = await nextStep(apps, one, records[one.slug]);
      const { way } = splitWay(one.slug);
      return next === undefined
        ? []
        : [
            {
              next,
              to:
                way === undefined || way === ownWayId(one.manifest)
                  ? `its ${reachWord(one.manifest)}`
                  : one.slug,
            },
          ];
    }),
  );
  return steps.flat();
}

/** Why a connection that is set up does not work, as its record has it; nothing where the next step says it. */
function whyNot(record: AppConnection | undefined): string | undefined {
  switch (record?.status) {
    case undefined:
    case "declined": {
      return undefined;
    }
    case "connected": {
      return "its setup changed since it was tested";
    }
    case "failed": {
      return `connecting it failed${record.error ? ` (${record.error.replace(/\.$/, "")})` : ""}`;
    }
    case "needs-approval": {
      return "the user has not allowed its server to run on this computer";
    }
    case "needs-key": {
      return "it needs a key from the user";
    }
    case "needs-sign-in": {
      return record.connectedAt === undefined
        ? "the user has not signed in"
        : "its sign-in lapsed";
    }
    case "needs-steps": {
      return "the user has steps to finish on this computer";
    }
  }
}

/** What would connect one that is set up; nothing where only its site is left. */
async function nextStep(
  apps: Pick<WorkspaceAppsConfig, "connections" | "oauth">,
  each: AppInfo,
  record: AppConnection | undefined,
): Promise<NextStep | undefined> {
  const { manifest, slug } = each;
  if (record?.status === "declined") {
    return { kind: "declined" };
  }
  const left = guideToWrite(each, await readAppGuide(slug));
  if (left.missing || left.prompts.length > 0) {
    return { app: splitWay(slug).app, kind: "guide", slug };
  }
  if (record?.ended === "refused") {
    // Moving an app to its site is for one that has connected nowhere; any
    // other has its site beside it.
    const site =
      splitWay(slug).way === undefined && (await isUnconnected(apps, each))
        ? await siteSetup(each)
        : undefined;
    return site && { kind: "site", slug, url: site.url };
  }
  const auth = "auth" in manifest ? manifest.auth.kind : undefined;
  const waitsOnUser =
    record?.status === "failed"
      ? auth === "oauth"
        ? !(await hasSignIn(apps, slug))
        : record.keyRefused === true
      : record?.status !== "connected";
  // One that takes nothing of the user is connected by its test alone, and so
  // is one whose setup changed or whose test failed for another reason.
  return manifest.type === "cli" ||
    (waitsOnUser && (auth !== "none" || manifest.type === "mcp-local"))
    ? { ...listedAs(each), gives: givesFor(each, record), kind: "ask", slug }
    : { kind: "test", slug };
}

/** Whether a sign-in is saved here, so a server that did not answer is tried again before the user is asked for another. */
async function hasSignIn(
  apps: Pick<WorkspaceAppsConfig, "oauth">,
  slug: string,
): Promise<boolean> {
  const { oauth } = apps;
  return (await oauth?.store.getTokens(slug)) !== undefined;
}

/** What the directory says of a further API; an app's own has its guide. */
function listedAs({ manifest, slug }: AppInfo): Pick<AskStep, "listed"> {
  const entry = catalogEntryForApp(slug, manifest);
  const api =
    manifest.type === "api" && splitWay(slug).way !== undefined && entry
      ? catalogApiAt(entry, manifest.url)
      : undefined;
  return api === undefined ? {} : { listed: { adds: api.adds } };
}

function givesFor(
  { manifest, slug }: Pick<AppInfo, "manifest" | "slug">,
  record?: AppConnection,
): UserGives {
  if (manifest.type === "cli" || record?.status === "needs-steps") {
    return { kind: "steps" };
  }
  if (manifest.type === "web") {
    return { kind: "sign-in" };
  }
  if (manifest.type === "mcp-local" && record?.status !== "needs-key") {
    return { kind: "allow" };
  }
  return manifest.auth.kind === "oauth"
    ? { kind: "sign-in" }
    : {
        again: record?.connectedAt !== undefined || record?.keyRefused === true,
        keyName:
          "url" in manifest
            ? catalogKeyHelp(slug, manifest.url)?.keyName
            : undefined,
        kind: "key",
      };
}

/** What would give an app a connection it has none of. */
function stepToAdd(
  { app, connections }: Standing,
  reach: Reached,
): NextStep | undefined {
  const { manifest, slug } = app;
  const listed = listedWay(app, reach);
  if (reach === "tools") {
    // An app with an API is worked by it, and one the person put on its site
    // stays there.
    return listed === undefined ||
      manifest.type !== "web" ||
      manifest.webChosen === true ||
      connections.some((each) => each.manifest.type === "api")
      ? undefined
      : {
          gives: givesFor({ manifest: listed.manifest, slug }),
          isNew: true,
          kind: "ask",
          slug: waySlug(slug, reach),
        };
  }
  if (manifest.type !== "web" && manifest.type !== "mcp") {
    return undefined;
  }
  const entry = catalogEntryForApp(slug, manifest);
  const api = listed && entry && catalogApi(entry);
  if (api !== undefined) {
    // An app on its site because the service refused the sign-in stays there
    // where its API takes the same one.
    return manifest.type === "web" &&
      manifest.webChosen === true &&
      api.auth === "oauth"
      ? undefined
      : apiStep(slug, api);
  }
  if (entry?.barsUserKeys) {
    return {
      kind: "barred",
      service: entry.name,
      slug: waySlug(slug, reach),
    };
  }
  if (manifest.type === "web" || isOnThisComputer(manifest)) {
    return undefined;
  }
  const surface = entry?.interfaces.find(
    ({ endpoint, format }) =>
      endpoint !== undefined && format !== "mcp" && format !== "cli",
  );
  return {
    auth: catalogKeyPlacement(surface?.auth) ?? "bearer",
    endpoint: surface?.endpoint,
    kind: "add",
    slug: waySlug(slug, reach),
  };
}

/** What asks for a service's API that nobody has added. */
export function apiStep(slug: string, { adds, auth, keyName }: CatalogApi) {
  return {
    gives: auth === "oauth" ? { kind: "sign-in" } : { keyName, kind: "key" },
    isNew: true,
    kind: "ask",
    listed: { adds },
    slug: waySlug(slug, "api"),
  } satisfies AskStep;
}

/**
 * What an API the directory lists takes, for a name nothing is set up as
 * (`asana.api`), so it is read before the user is asked for anything, and what
 * connecting it takes. Undefined where asking for the name would add no API.
 */
export async function apiToAdd(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  name: string,
  role: Role,
): Promise<{ reference: string; toConnect: string } | undefined> {
  const { app: slug, way } = splitWay(name);
  if (way !== "api") {
    return undefined;
  }
  const loaded = await loadApp(slug);
  const entry = loaded.isOk()
    ? catalogEntryForApp(slug, loaded.value.manifest)
    : loaded.error.reason === "not-found"
      ? await serviceNotSetUp(slug)
      : undefined;
  const api = entry && catalogApi(entry);
  if (entry === undefined || api === undefined) {
    return undefined;
  }
  const next = loaded.isOk()
    ? stepToAdd(await standingOf(apps, loaded.value), way)
    : directorySetsUp(entry)
      ? apiStep(slug, api)
      : undefined;
  return next?.kind === "ask"
    ? {
        // As a request to it hands it over once it is added (`wayReference`).
        reference: apiReference({ ...api, app: slug, url: api.endpoint }),
        toConnect: apiNotAdded(entry.name, next, role),
      }
    : undefined;
}

function isOnThisComputer(manifest: AppManifest): boolean {
  const url = "url" in manifest ? URL.parse(manifest.url) : null;
  return url !== null && isLoopbackHost(url.hostname);
}

/** A service the directory has and no app is set up for, by the name asked for. */
async function notSetUpHere(
  slug: string,
  role: Role,
): Promise<string | undefined> {
  const entry = await serviceNotSetUp(slug);
  if (entry === undefined) {
    return undefined;
  }
  return directorySetsUp(entry)
    ? notSetUp(slug, entry.name, role)
    : notSetUpByName(slug, entry.name);
}

async function serviceNotSetUp(
  slug: string,
): Promise<AppCatalogEntry | undefined> {
  const entry = getAppCatalog().find((each) => each.slug === slug);
  return entry && (await otherAppsOfService(slug, entry.slug)).length === 0
    ? entry
    : undefined;
}

/**
 * What else reaches the app's service beside the connection in use, as a
 * listing of its tools ends and its guide is handed over with: each other
 * connection that works, the API the directory has for it, and its site.
 */
export async function otherWays(
  apps: WorkspaceAppsConfig,
  inUse: AppInfo,
  role: Role,
): Promise<string | undefined> {
  const loaded = await loadApp(splitWay(inUse.slug).app);
  const reach = ownWayId(inUse.manifest);
  if (loaded.isErr() || reach === undefined) {
    return undefined;
  }
  const standing = await standingOf(apps, loaded.value);
  const { app, connections, records } = standing;
  const others = connections.filter(
    (each) => each.slug !== inUse.slug && ownWayId(each.manifest) !== undefined,
  );
  const api = await goesBy(
    apps,
    connections.filter(({ manifest }) => manifest.type === "api"),
    "api",
    undefined,
  );
  const offer =
    reach === "api" || (api !== undefined && isWorking(standing, api))
      ? undefined
      : api === undefined
        ? stepToAdd(standing, "api")
        : await nextStep(apps, api, records[api.slug]);
  return otherWaysText({
    // Only an API the directory has or the app does: a listing says nothing
    // of one nobody knows of.
    api: offer?.kind === "add" || offer?.kind === "barred" ? undefined : offer,
    app: app.slug,
    connected: others
      .filter((each) => isWorking(standing, each))
      .map(workingConnection),
    name: app.name,
    reach,
    role,
    site: reach === "tools" ? siteToTry(standing) : undefined,
  });
}
