import { getWorkspaceConfig } from "../workspace-config";
import {
  missingInTask,
  nameOne,
  type NextStep,
  notSetUp,
  otherWaysText,
  type Reached,
  reachRefusal,
  type SiteToTry,
  type UserGives,
  type WorkingConnection,
} from "../../model-text/commands/app-ways-model-text";
import { ownWayId, reachWord, splitWay, waySlug } from "./app-ways";
import {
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
import { isUnconnected, listedWay, siteSetup } from "./set-up";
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

async function standingOf(app: AppInfo): Promise<Standing> {
  const [connections, records] = await Promise.all([
    withWays([app]),
    getWorkspaceConfig().apps.connections.list(),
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
  const standing = await standingOf(loaded.value);
  const suiting = standing.connections.filter(
    ({ manifest }) => ownWayId(manifest) === reach,
  );
  const asked =
    way === undefined
      ? await goesBy(suiting, reach, url)
      : suiting.find((each) => isNamed(each, name));
  if (asked !== undefined && isWorking(standing, asked)) {
    return asked;
  }
  if (way === undefined && asked === undefined && suiting.length > 1) {
    const working = suiting.filter((each) => isWorking(standing, each));
    return {
      refused:
        working.length === 0
          ? await refusal(standing, suiting, reach, role)
          : nameOne(
              base,
              reach,
              working.map(({ slug }) => slug),
            ),
    };
  }
  return {
    refused: await refusal(standing, asked ? [asked] : [], reach, role),
  };
}

/** What a call is told of a connection that stopped working while it ran: as `reachFor` would tell the next one. */
export async function reachLost(app: AppInfo, role: Role): Promise<string> {
  const reach = ownWayId(app.manifest) ?? "tools";
  const again = await reachFor(app.slug, reach, { role });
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
        (await keyOrigins(each.slug, each.manifest)).includes(origin)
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

/** `asked` is what the call goes by: more than one where the app has several and goes by none. */
async function refusal(
  standing: Standing,
  asked: readonly AppInfo[],
  reach: Reached,
  role: Role,
): Promise<string> {
  const { app, connections, records } = standing;
  const working = connections.filter((each) => isWorking(standing, each));
  const [only] = asked.length === 1 ? asked : [];
  const askedWay = only && splitWay(only.slug).way;
  const toAdd = asked.length === 0 ? stepToAdd(standing, reach) : undefined;
  const steps =
    toAdd === undefined
      ? await stepsFor(standing, asked)
      : [{ next: toAdd, to: `its ${reach === "api" ? "API" : "tools"}` }];
  // What an app is set up on is its site's own row where that is a site.
  if (
    steps.length === 0 &&
    working.length === 0 &&
    !asked.includes(app) &&
    app.manifest.type !== "web"
  ) {
    steps.push(...(await stepsFor(standing, [app])));
  }
  return reachRefusal({
    app: app.slug,
    connected: working.map(workingConnection),
    missing:
      only === undefined || askedWay === undefined || askedWay === reach
        ? { reach }
        : { slug: only.slug },
    role,
    site:
      app.manifest.type === "web" && working.includes(app)
        ? undefined
        : siteToTry(standing),
    steps,
    why: only && whyNot(records[only.slug]),
  });
}

/** What would connect each of an app's connections, where anything would. */
async function stepsFor(
  { records }: Standing,
  each: readonly AppInfo[],
): Promise<{ next: NextStep; to: string }[]> {
  const steps = await Promise.all(
    each.map(async (one) => {
      const next = await nextStep(one, records[one.slug]);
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
      splitWay(slug).way === undefined && (await isUnconnected(each))
        ? await siteSetup(each)
        : undefined;
    return site && { kind: "site", slug, url: site.url };
  }
  const auth = "auth" in manifest ? manifest.auth.kind : undefined;
  const waitsOnUser =
    record?.status === "failed"
      ? auth === "oauth" || record.keyRefused === true
      : record?.status !== "connected";
  // One that takes nothing of the user is connected by its test alone, and so
  // is one whose setup changed or whose test failed for another reason.
  return manifest.type === "cli" ||
    (waitsOnUser && (auth !== "none" || manifest.type === "mcp-local"))
    ? { ...addsOf(each), gives: givesFor(each, record), kind: "ask", slug }
    : { kind: "test", slug };
}

function addsOf({ manifest, slug }: AppInfo): { adds?: string } {
  const entry = catalogEntryForApp(slug, manifest);
  const adds =
    manifest.type === "api" && splitWay(slug).way !== undefined && entry
      ? catalogApiAt(entry, manifest.url)?.adds
      : undefined;
  return adds === undefined ? {} : { adds };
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
  const add = (gives: UserGives, adds?: string): NextStep => ({
    ...(adds !== undefined && { adds }),
    gives,
    isNew: true,
    kind: "ask",
    slug: waySlug(slug, reach),
  });
  if (reach === "tools") {
    // An app with an API is worked by it, and one the person put on its site
    // stays there.
    return listed === undefined ||
      manifest.type !== "web" ||
      manifest.webChosen === true ||
      connections.some((each) => each.manifest.type === "api")
      ? undefined
      : add(givesFor({ manifest: listed.manifest, slug }));
  }
  if (manifest.type !== "web" && manifest.type !== "mcp") {
    return undefined;
  }
  const entry = catalogEntryForApp(slug, manifest);
  if (listed !== undefined) {
    return add(
      givesFor({ manifest: listed.manifest, slug }),
      entry && catalogApi(entry)?.adds,
    );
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

function isOnThisComputer(manifest: AppManifest): boolean {
  const url = "url" in manifest ? URL.parse(manifest.url) : null;
  return url !== null && isLoopbackHost(url.hostname);
}

/** A service the directory has and no app is set up for, by the name asked for. */
async function notSetUpHere(
  slug: string,
  role: Role,
): Promise<string | undefined> {
  const entry = getAppCatalog().find((each) => each.slug === slug);
  return entry === undefined ||
    (await otherAppsOfService(slug, entry.slug)).length > 0
    ? undefined
    : notSetUp(slug, entry.name, role);
}

/**
 * What else reaches the app's service beside the connection in use, as a
 * listing of its tools ends and its guide is handed over with: each other
 * connection that works, the API the directory has for it, and its site.
 */
export async function otherWays(
  inUse: AppInfo,
  role: Role,
): Promise<string | undefined> {
  const loaded = await loadApp(splitWay(inUse.slug).app);
  const reach = ownWayId(inUse.manifest);
  if (loaded.isErr() || reach === undefined) {
    return undefined;
  }
  const standing = await standingOf(loaded.value);
  const { app, connections, records } = standing;
  const others = connections.filter(
    (each) => each.slug !== inUse.slug && ownWayId(each.manifest) !== undefined,
  );
  const api = await goesBy(
    connections.filter(({ manifest }) => manifest.type === "api"),
    "api",
    undefined,
  );
  const offer =
    reach === "api" || (api !== undefined && isWorking(standing, api))
      ? undefined
      : api === undefined
        ? stepToAdd(standing, "api")
        : await nextStep(api, records[api.slug]);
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
