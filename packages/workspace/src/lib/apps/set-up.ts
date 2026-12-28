import {
  type AppCatalogEntry,
  type AppWay,
  type CatalogApi,
  catalogApi,
  catalogEndpointNeedsClient,
  catalogEntryAppProgram,
  catalogEntryForApp,
  catalogEntryScriptedApp,
  getAppCatalog,
  knownAddressAt,
  serviceManifestFields,
} from "./catalog";
import { appChanged } from "./changed";
import { readConnection, recordConnection } from "./connection";
import { isEqual, omit } from "radashi";
import {
  type AppManifest,
  AppManifestSchema,
  type AppSlug,
  AppSlugSchema,
  type WebAppManifest,
  WebAppManifestSchema,
} from "./manifest";
import {
  type AppInfo,
  guidePlaceholdersLeft,
  guideSkeleton,
  listApps,
  loadApp,
  withWays,
  writeApp,
} from "./store";
import { ownWayId, splitWay, waySlug } from "./app-ways";
import { otherAppsOfService } from "./service-siblings";
import { webInsteadUrl } from "./site";
import { credentialOrigin } from "./origin-bound";
import {
  apiBarred,
  reachedAlready,
} from "../../model-text/commands/app-ways-model-text";
import { runAppTest } from "./test-app";
import { bundledMacAppHere } from "./mac-app";
import { describeLocalLaunch } from "./mcp/local-server";
import { catalogWays } from "./ways";
import { wayOfApp } from "./app-way";
import { type CommandSignIn } from "./command-sign-ins";
import {
  appProgramWayIn,
  catalogKeyPlacement,
  catalogKeyWayIn,
  catalogSignInKind,
  catalogWayIn,
  type CatalogWayIn,
  parseAuth,
} from "./way-in";

const OPEN_TEST_TIMEOUT_MS = 30_000;

/**
 * Sets a service the directory lists up as an app, from the way in the
 * directory has for it, with no agent: what the agent would otherwise copy
 * out of `instrument app catalog` and could get wrong. Writes the app and leaves
 * the app waiting on the one thing only the user gives (a sign-in, a key,
 * the go-ahead to run a server, signing in on the site); a server that
 * wants none of those is tested and connected on the spot.
 *
 * A service already set up gets one more app beside the first, under the
 * next free slug (gmail, then gmail-2), for a second account; nothing that
 * is already there is written over. One of the Mac's own apps is set up on
 * the server the app ships for it, under the Mac app's own name, and waits
 * on the person's go-ahead like any server that runs here, as a Mac app the
 * directory has scripts for is once its steps are done; on a computer
 * that can't run it, as for a way in the directory cannot finish alone (an
 * API whose guide still has to be written), the answer is `agent`, which the
 * caller hands to the agent.
 *
 * `way` names one of the service's ways (`catalogWays`) to set it up on in
 * place of the first. On `site`, a service that signs in directly is set up
 * on its site, as one whose only way in is its site: the person is on it,
 * and the app's page offers the direct sign-in afterwards. On
 * `token`, a service the directory reaches by a sign-in and lists a key for
 * as well (`catalogKeyWayIn`) is set up on the key; with no way named, an
 * app waiting on that key is taken up again as it is, since the person
 * chose the key.
 *
 * A command on this computer (`cli`) is written as an app that waits on its
 * way's steps, and connected on the spot when they are already done.
 */
export async function setUpFromDirectory({
  address,
  replacing,
  signal,
  slug: entrySlug,
  way: wayId,
}: {
  /** The page the person adds the service from, saved in place of the directory's `home` where it is their own address of it (`knownAddressAt`). */
  address?: string | undefined;
  /** An app of the service to write the directory's way over, connected or not, in place of one that never connected. */
  replacing?: AppSlug;
  signal?: AbortSignal;
  slug: string;
  /** The id of the way to set up on, where it is not the first. */
  way?: string;
}): Promise<{ kind: "agent" } | { kind: "set-up"; slug: AppSlug }> {
  const entry = getAppCatalog().find(
    (candidate) => candidate.slug === entrySlug,
  );
  if (entry === undefined) {
    return { kind: "agent" };
  }
  const byKey = wayId === "token";
  const onSite = wayId === "site";
  const keyWay = catalogKeyWayIn(entry)?.way;
  const way = setUpWayIn(entry, wayId);
  const macApp =
    (way.kind === "mac-app" && entry.family === "apple") ||
    way.kind === "app-scripts"
      ? bundledMacAppHere(way.bundleId)
      : undefined;
  const name = macApp?.name ?? entry.name;
  const { apps: present, invalid } = await listApps();
  // A Mac app has one of itself, which covers every account added to it.
  const already = macApp
    ? present.find(
        (app) =>
          app.manifest.type === "mcp-local" &&
          app.manifest.runtime === "bundled" &&
          app.manifest.package === macApp.server,
      )
    : undefined;
  if (already) {
    return { kind: "set-up", slug: already.slug };
  }
  // One set up and left before it ever connected is taken up again, rather
  // than joined by a second, and set up afresh when the directory now
  // reaches the service another way: an older directory may have listed a
  // way in that cannot connect.
  const waiting = present.find(
    (app) =>
      (replacing === undefined
        ? app.neverConnected === true
        : app.slug === replacing) &&
      catalogEntryForApp(app.slug, app.manifest)?.slug === entry.slug,
  );
  const fields = serviceManifestFields(entry, {
    anotherAccount: present.some(
      (app) =>
        app !== waiting &&
        catalogEntryForApp(app.slug, app.manifest)?.slug === entry.slug,
    ),
    web: way.kind === "web",
  });
  const written = manifestFor(entry, way, fields, macApp);
  const ownAddress =
    address === undefined ? undefined : knownAddressAt(entry, address);
  const candidate =
    written !== undefined && ownAddress !== undefined
      ? atOwnAddress(written, ownAddress)
      : written;
  if (candidate === undefined) {
    return waiting ? { kind: "set-up", slug: waiting.slug } : { kind: "agent" };
  }
  // An app written over keeps the account it was signed in as.
  const manifest = AppManifestSchema.parse({
    ...candidate,
    ...(replacing !== undefined &&
      waiting?.manifest.account !== undefined && {
        account: waiting.manifest.account,
      }),
  });
  const keyManifest =
    !byKey && !onSite && keyWay !== undefined
      ? AppManifestSchema.parse(manifestFor(entry, keyWay, fields))
      : undefined;
  if (
    waiting &&
    (reachedSameWay(waiting.manifest, manifest) ||
      (keyManifest !== undefined &&
        reachedSameWay(waiting.manifest, keyManifest)))
  ) {
    return { kind: "set-up", slug: waiting.slug };
  }
  // A broken file keeps its id, so the next app of the service passes it by.
  const taken = new Set([
    ...present.map((app) => String(app.slug)),
    ...invalid.map((app) => app.slug),
  ]);
  const slug =
    waiting?.slug ?? AppSlugSchema.parse(nextFreeSlug(entry.slug, taken));
  const guide = guideSkeleton(manifest, entry, slug);
  if (guidePlaceholdersLeft(manifest, guide).length > 0) {
    return waiting ? { kind: "set-up", slug: waiting.slug } : { kind: "agent" };
  }
  await writeApp({
    guide,
    manifest,
    name,
    replacesGuide: waiting !== undefined,
    slug,
  });

  await startConnecting({ manifest, name, signal, slug });
  return { kind: "set-up", slug };
}

/**
 * Leaves a setup just written waiting on the one thing only the person
 * gives, or, where it wants nothing of them, tests it, which is the whole of
 * connecting.
 */
async function startConnecting({
  manifest,
  name,
  signal,
  slug,
}: {
  manifest: AppManifest;
  name: string;
  signal?: AbortSignal | undefined;
  slug: AppSlug;
}): Promise<void> {
  if (
    manifest.type === "cli" ||
    (manifest.type === "mcp" && manifest.auth.kind === "none") ||
    (wayOfApp(slug, manifest, name)?.before ?? 0) > 0
  ) {
    // Nothing for the user to give here yet: the test is the whole of
    // connecting, or leaves the app waiting on the steps not yet done, or
    // on what it needs once they are.
    await runAppTest({
      signal: AbortSignal.any([
        AbortSignal.timeout(OPEN_TEST_TIMEOUT_MS),
        ...(signal ? [signal] : []),
      ]),
      slug,
    });
  } else {
    await recordConnection(slug, {
      status:
        manifest.type === "mcp-local"
          ? "needs-approval"
          : manifest.type === "web" || manifest.auth.kind === "oauth"
            ? "needs-sign-in"
            : "needs-key",
    });
  }
  await appChanged(slug);
}

/**
 * Sets up the app a command's sign-in is connected as (`commandSignIn`),
 * beside any app of its service: each is connected and taken away alone.
 */
export async function setUpCommand(signIn: CommandSignIn): Promise<void> {
  const entry = getAppCatalog().find(({ slug }) => slug === signIn.service);
  const slug = AppSlugSchema.parse(signIn.slug);
  const manifest = AppManifestSchema.parse({
    command: signIn.command,
    service: signIn.service,
    type: "cli",
  });
  await writeApp({
    guide: guideSkeleton(manifest, entry, slug),
    manifest,
    name: `${entry?.name ?? signIn.service} command line`,
    slug,
  });
}

/**
 * The way in `setUpFromDirectory` sets a service up on for one of its ways
 * (`catalogWays`), named by its id, or for its first where none is named:
 * the key the directory lists beside a sign-in for `token`, the app on this
 * computer for `app`, the site for `site` where the first way in is a
 * sign-in, and otherwise the first way in.
 */
export function setUpWayIn(
  entry: AppCatalogEntry,
  wayId?: string,
): CatalogWayIn {
  const directWay = catalogWayIn(entry);
  const keyWay = catalogKeyWayIn(entry)?.way;
  return wayId === "token" && keyWay !== undefined
    ? keyWay
    : wayId === "app"
      ? (appWayIn(entry) ?? directWay)
      : wayId === "site" && catalogSignInKind(directWay) === "sign-in"
        ? { kind: "web", url: entry.home ?? `https://${entry.domain}` }
        : directWay;
}

/**
 * The server on this computer that Connect on a service's own way in sets up
 * and, once allowed, runs: what runs in the words the go-ahead is asked with
 * (`describeLocalLaunch`), and whether it is a program inside the service's
 * app, which nothing installs. Undefined for a service reached any other way,
 * one of the Mac's own apps among them.
 */
export function catalogEntryLocalServer(
  entry: AppCatalogEntry,
): { inApp: boolean; runs: string } | undefined {
  // The setup Connect writes, but for one of the Mac's own apps, which is
  // written only with the app this computer runs. Nothing is said for a
  // setup this build cannot read or build, which Connect cannot write either.
  let candidate: ReturnType<typeof manifestFor>;
  try {
    candidate = manifestFor(
      entry,
      catalogWayIn(entry),
      serviceManifestFields(entry, { anotherAccount: false, web: false }),
    );
  } catch {
    return undefined;
  }
  const { data: manifest } = AppManifestSchema.safeParse(candidate);
  return manifest?.type === "mcp-local"
    ? {
        inApp: manifest.runtime === "app",
        runs: describeLocalLaunch(manifest, entry.name),
      }
    : undefined;
}

/** Whether a service can be set up from its name alone (`setUpFromDirectory`), so asking for it is all there is to do. */
export function directorySetsUp(entry: AppCatalogEntry): boolean {
  const way = catalogWayIn(entry);
  const macApp =
    (way.kind === "mac-app" && entry.family === "apple") ||
    way.kind === "app-scripts"
      ? bundledMacAppHere(way.bundleId)
      : undefined;
  const { data: manifest } = AppManifestSchema.safeParse(
    manifestFor(
      entry,
      way,
      serviceManifestFields(entry, {
        anotherAccount: false,
        web: way.kind === "web",
      }),
      macApp,
    ),
  );
  return (
    manifest !== undefined &&
    guidePlaceholdersLeft(manifest, guideSkeleton(manifest, entry)).length === 0
  );
}

/**
 * Sets an app up again from the directory when its server signs in only with
 * a client registered ahead of time that Instrument does not have: an app set
 * up from an older directory, or signed in with a client since withdrawn,
 * which no sign-in can connect. Whether it connected before makes no
 * difference, since the sign-in this stands in for would be refused. Whether
 * it was set up again, under the same slug.
 */
export async function setUpAgainIfUnreachable(
  slug: AppSlug,
  signal?: AbortSignal,
): Promise<boolean> {
  const { apps } = await listApps();
  const app = apps.find((candidate) => candidate.slug === slug);
  if (
    app === undefined ||
    app.manifest.type !== "mcp" ||
    !catalogEndpointNeedsClient(app.manifest.url)
  ) {
    return false;
  }
  const entry = catalogEntryForApp(app.slug, app.manifest);
  if (entry === undefined) {
    return false;
  }
  const result = await setUpFromDirectory({
    replacing: slug,
    signal,
    slug: entry.slug,
  });
  return result.kind === "set-up" && result.slug === slug;
}

/**
 * What the service calls the key it can be set up on instead of the sign-in
 * the directory reaches it by (`catalogKeyWayIn`), where the directory can
 * set that up with no agent; undefined where it cannot.
 */
export function directoryKeyWay(
  entry: AppCatalogEntry,
): undefined | { keyName: string } {
  const keyWay = catalogKeyWayIn(entry);
  const candidate =
    keyWay &&
    manifestFor(
      entry,
      keyWay.way,
      serviceManifestFields(entry, { anotherAccount: false, web: false }),
    );
  const manifest = AppManifestSchema.safeParse(candidate).data;
  return keyWay !== undefined &&
    manifest !== undefined &&
    guidePlaceholdersLeft(manifest, guideSkeleton(manifest, entry)).length === 0
    ? { keyName: keyWay.keyName }
    : undefined;
}

/**
 * The ways to connect a service besides the sign-in it is first reached by,
 * its own or its site's, as its page lists them under that sign-in: the key
 * the directory lists for it, its app on this computer, its site, and then
 * a chat. Empty for a service first reached any other way, or with nothing
 * but a chat beside its sign-in.
 */
export function catalogOtherWays(
  entry: AppCatalogEntry,
): Pick<AppWay, "id" | "label" | "line">[] {
  const [first, ...rest] = catalogWays(entry);
  if (first?.id !== "sign-in" && first?.id !== "site") {
    return [];
  }
  const others = rest.filter(
    (way) =>
      (way.id === "token" && directoryKeyWay(entry) !== undefined) ||
      way.id === "app" ||
      way.id === "site",
  );
  const agent = rest.find((way) => way.id === "agent");
  return others.length === 0 || agent === undefined
    ? []
    : [...others, agent].map(({ id, label, line }) => ({ id, label, line }));
}

/** A way the directory lists for an app's service, ready to be set up. */
export interface ListedWay {
  /** What the service calls the key it takes, where it takes one. */
  keyName?: string;
  manifest: AppManifest;
}

/**
 * The way the directory lists for the app's service beside the one it is set
 * up on, complete enough to connect with nothing looked up: its API
 * (`catalogApi`), or its server's tools. It keeps the person's own address of
 * the service (`home`), which the app has or its site is at.
 */
export function listedWay(
  { manifest, slug }: Pick<AppInfo, "manifest" | "slug">,
  id: string,
): ListedWay | undefined {
  const entry = catalogEntryForApp(slug, manifest);
  if (entry === undefined || ownWayId(manifest) === id) {
    return undefined;
  }
  const api = id === "api" ? catalogApi(entry) : undefined;
  const way = id === "tools" ? catalogWayIn(entry) : undefined;
  const setup = api
    ? apiManifest(entry, api)
    : way?.kind === "mcp" || way?.kind === "local"
      ? manifestFor(entry, way, serviceFields(entry))
      : undefined;
  const address =
    manifest.type === "web"
      ? knownAddressAt(entry, manifest.url)
      : "home" in manifest
        ? manifest.home
        : undefined;
  const candidate = AppManifestSchema.safeParse(
    setup && address !== undefined ? atOwnAddress(setup, address) : setup,
  );
  return candidate.success
    ? {
        ...(api?.keyName !== undefined && { keyName: api.keyName }),
        manifest: candidate.data,
      }
    : undefined;
}

/** The setup of a service's API as the directory gives it whole; undefined where it names no place this build can put its key. */
function apiManifest(entry: AppCatalogEntry, api: CatalogApi) {
  const auth = catalogKeyPlacement(api.auth);
  if (auth === undefined) {
    return undefined;
  }
  return {
    ...serviceFields(entry),
    auth: parseAuth(auth, "api"),
    ...(api.headers && { headers: api.headers }),
    test: apiTest(api),
    type: "api",
    url: api.endpoint,
  };
}

/** The request that proves a key for a listed API, as a setup has it. */
export function apiTest({ test: { body, method, path } }: CatalogApi) {
  return {
    ...(body !== undefined && {
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    ...(method && { method }),
    path,
  };
}

function serviceFields(entry: AppCatalogEntry) {
  return serviceManifestFields(entry, { anotherAccount: false, web: false });
}

/** What adding a way to an app came to (`addWay`). */
export type AddedWay =
  /** Nothing was given to set up, and the directory lists no such way. */
  | { kind: "not-listed" }
  | { kind: "refused"; message: string }
  /** What to connect: the way, or the app where that is its own setup. */
  | { kind: "ready"; slug: AppSlug; wrote: boolean };

/**
 * Adds a way to an app: its service's API (`api`) or its server's tools
 * (`tools`) from the directory, or any other, on the setup given.
 *
 * An app that has connected on no computer has nothing to add beside yet, so
 * its own setup becomes the way instead: its slug, name and account stay, and
 * what was saved for the setup it had (a key, a sign-in's tokens) stays under
 * the slug for a move back. A further one beside it, under an id of its own,
 * is a way all the same. A connected app's own setup is never touched: the
 * way is a record beside it, on this computer alone until it connects. One
 * that would reach an address another connection of the app is already at, the
 * same way, is refused, since nothing could say which to use there; a server
 * and an API can share one.
 */
export async function addWay(
  slug: string,
  id: string,
  {
    beside = false,
    manifest: given,
    signal,
  }: {
    /** Leaves the app's own setup be, connected or not: it is asked for as well. */
    beside?: boolean;
    manifest?: AppManifest;
    signal?: AbortSignal;
  } = {},
): Promise<AddedWay> {
  const loaded = await loadApp(splitWay(slug).app);
  if (loaded.isErr()) {
    return { kind: "refused", message: loaded.error.message };
  }
  const app = loaded.value;
  const own = ownWayId(app.manifest);
  const entry = catalogEntryForApp(app.slug, app.manifest);
  if (given === undefined && own === id) {
    return { kind: "ready", slug: app.slug, wrote: false };
  }
  const manifest = given ?? listedWay(app, id)?.manifest;
  if (manifest === undefined) {
    return id === "api" && entry?.barsUserKeys
      ? {
          kind: "refused",
          message: apiBarred({
            service: entry.name,
            slug: waySlug(app.slug, id),
          }),
        }
      : { kind: "not-listed" };
  }
  if (!beside && ownWayId(manifest) === id && (await isUnconnected(app))) {
    if (reachedSameWay(app.manifest, manifest)) {
      return { kind: "ready", slug: app.slug, wrote: false };
    }
    await setUpAgainOn(app, manifest, signal);
    return { kind: "ready", slug: app.slug, wrote: true };
  }
  if (own === id) {
    return { kind: "ready", slug: app.slug, wrote: false };
  }
  const name = waySlug(app.slug, id);
  const connections = await withWays([app]);
  const here = connections.find((each) => each.slug === name);
  if (here && reachedSameWay(here.manifest, manifest)) {
    return { kind: "ready", slug: name, wrote: false };
  }
  // A way that has connected keeps its setup, as an app does.
  const taken =
    here && !here.neverConnected
      ? here
      : sameAddress(connections, name, manifest);
  if (taken) {
    return {
      kind: "refused",
      message: reachedAlready(taken.slug, credentialOrigin(taken.manifest)),
    };
  }
  // The app's guide is its ways' too, and an API's reference is the
  // directory's (`wayReference`), so none is stored.
  await writeApp({
    guide: "",
    manifest,
    name: app.name,
    replacesGuide: true,
    slug: name,
  });
  await startConnecting({ manifest, name: app.name, signal, slug: name });
  return { kind: "ready", slug: name, wrote: true };
}

/**
 * Another of an app's connections that reaches the address a setup would, the
 * same way, so nothing could say which of the two to use there.
 */
export function sameAddress(
  connections: readonly AppInfo[],
  name: string,
  manifest: AppManifest,
): AppInfo | undefined {
  return connections.find(
    (each) =>
      each.slug !== name &&
      ownWayId(each.manifest) === ownWayId(manifest) &&
      credentialOrigin(each.manifest) === credentialOrigin(manifest),
  );
}

/** Puts an app that has connected nowhere on another setup, under the same slug, name and account, waiting on what that one needs. */
async function setUpAgainOn(
  app: AppInfo,
  setup: AppManifest,
  signal: AbortSignal | undefined,
): Promise<void> {
  const { name, slug } = app;
  const { account } = app.manifest;
  const manifest = AppManifestSchema.parse({
    ...setup,
    ...(account !== undefined && { account }),
  });
  await writeApp({
    guide: guideSkeleton(
      manifest,
      catalogEntryForApp(slug, app.manifest),
      slug,
    ),
    manifest,
    name,
    replacesGuide: true,
    slug,
  });
  await startConnecting({ manifest, name, signal, slug });
}

/**
 * The setup of an app on its service's site: at the person's own address of
 * it where the app has one. Undefined where no site is known. One whose
 * service signs in directly says the site was chosen, so nothing offers to
 * move it back.
 */
export async function siteSetup(
  app: AppInfo,
): Promise<undefined | WebAppManifest> {
  const { manifest, slug } = app;
  const entry = catalogEntryForApp(slug, manifest);
  const url =
    webInsteadUrl(slug, manifest) ??
    // Its front page, as a service whose only way in is its site is set up on.
    (entry && manifest.type !== "mcp-local"
      ? `https://${entry.domain}`
      : undefined);
  if (url === undefined) {
    return undefined;
  }
  if (entry === undefined) {
    return WebAppManifestSchema.parse({ type: "web", url });
  }
  const setup = {
    ...serviceManifestFields(entry, {
      anotherAccount: (await otherAppsOfService(slug, entry.slug)).length > 0,
      web: true,
    }),
    type: "web",
    url,
    ...(catalogSignInKind(catalogWayIn(entry)) === "sign-in" && {
      webChosen: true,
    }),
  };
  return WebAppManifestSchema.parse(
    "home" in manifest && manifest.home !== undefined
      ? atOwnAddress(setup, manifest.home)
      : setup,
  );
}

/** Moves an app that has connected nowhere to its service's site (`siteSetup`). */
export async function moveToSite(
  app: AppInfo,
  site: WebAppManifest,
  signal?: AbortSignal,
): Promise<void> {
  await setUpAgainOn(app, site, signal);
}

/** Whether an app has connected nowhere: on no computer that has said so, and not on this one. */
export async function isUnconnected(app: AppInfo): Promise<boolean> {
  return (
    app.neverConnected === true &&
    (await readConnection(app.slug))?.status !== "connected"
  );
}

/**
 * Moves an app that never connected between the sign-in the directory
 * reaches its service by and the key it lists beside it (`catalogKeyWayIn`):
 * "Use a key instead" and "Sign in instead" on the app's page. False, writing
 * nothing, for an app that has connected, whose service lists no such pair,
 * or that is on that way already.
 */
export async function switchWayIn(
  slug: AppSlug,
  to: "sign-in" | "token",
): Promise<boolean> {
  const loaded = await loadApp(slug);
  if (loaded.isErr() || !(await isUnconnected(loaded.value))) {
    return false;
  }
  const entry = catalogEntryForApp(slug, loaded.value.manifest);
  const keyWay = entry && catalogKeyWayIn(entry);
  if (entry === undefined || keyWay === undefined) {
    return false;
  }
  const manifest = AppManifestSchema.parse(
    manifestFor(
      entry,
      to === "token" ? keyWay.way : catalogWayIn(entry),
      serviceFields(entry),
    ),
  );
  const id = ownWayId(manifest);
  const added = id && (await addWay(slug, id, { manifest }));
  return added?.kind === "ready" && added.wrote;
}

/**
 * The app on this computer as a way in to its service, where the directory
 * lists a server the app ships inside itself or serves while it runs, or
 * has scripts for it.
 */
function appWayIn(entry: AppCatalogEntry): CatalogWayIn | undefined {
  const reach = catalogWays(entry).find((way) => way.id === "app")?.reach;
  const scripted = catalogEntryScriptedApp(entry);
  if (scripted !== undefined && reach === scripted.reach) {
    return {
      bundleId: scripted.bundleId,
      kind: "app-scripts",
      name: scripted.name,
    };
  }
  if (reach?.program !== undefined) {
    const inApp = catalogEntryAppProgram(entry);
    return inApp && appProgramWayIn(inApp);
  }
  return reach?.endpoint === undefined
    ? undefined
    : {
        auth: catalogKeyPlacement(reach.auth) ?? "none",
        endpoint: reach.endpoint,
        kind: "mcp",
      };
}

/**
 * The setup a way in writes, before it is checked, or undefined for one the
 * directory cannot set up alone (a Mac app this computer does not run, an
 * API whose way in names no test).
 */
export function manifestFor(
  entry: AppCatalogEntry,
  way: CatalogWayIn,
  fields: ReturnType<typeof serviceManifestFields>,
  macApp?: ReturnType<typeof bundledMacAppHere>,
): Record<string, unknown> | undefined {
  return way.kind === "mcp"
    ? {
        auth: parseAuth(way.auth, "mcp"),
        ...fields,
        type: "mcp",
        url: way.endpoint,
      }
    : way.kind === "local"
      ? {
          ...(way.args.length > 0 && { args: way.args }),
          auth: serverAuth(way),
          ...(way.macApp !== undefined && { macApp: way.macApp }),
          package: way.package,
          runtime: way.runtime,
          ...fields,
          type: "mcp-local",
        }
      : way.kind === "app-program"
        ? {
            auth: serverAuth(way),
            macApp: way.bundleId,
            package: way.program,
            runtime: "app",
            ...fields,
            type: "mcp-local",
          }
        : way.kind === "api" && way.test !== undefined
          ? {
              auth: parseAuth(way.auth, "api"),
              ...fields,
              test: { path: way.test },
              type: "api",
              url: way.endpoint,
            }
          : way.kind === "web"
            ? {
                ...fields,
                type: "web",
                url: way.url,
              }
            : way.kind === "cli"
              ? {
                  command: way.command,
                  ...(entry.macBundleIds?.[0] && {
                    macApp: entry.macBundleIds[0],
                  }),
                  ...fields,
                  type: "cli",
                }
              : macApp
                ? {
                    auth: { kind: "none" },
                    macApp: macApp.bundleId,
                    package: macApp.server,
                    runtime: "bundled",
                    ...fields,
                    type: "mcp-local",
                  }
                : undefined;
}

/** A setup from the directory moved to the person's own address of the service: where a web app is, and what a hosted one opens. */
function atOwnAddress(
  setup: Record<string, unknown>,
  address: string,
): Record<string, unknown> {
  return setup.type === "web"
    ? // The vendor's sign-in page signs in to nothing at the person's own address.
      { ...omit(setup, ["signIn"]), url: address }
    : setup.type === "mcp" || setup.type === "api"
      ? { ...setup, home: address }
      : setup;
}

/** What a server that runs on this machine takes: a key in the variable its way in names, or nothing. */
function serverAuth({ envVar }: { envVar?: string }) {
  return envVar === undefined ? { kind: "none" } : { envVar, kind: "env" };
}

/** Whether two setups reach a service the same way: kind, address, server package and sign-in. */
function reachedSameWay(a: AppManifest, b: AppManifest): boolean {
  const way = (manifest: AppManifest) => ({
    auth: "auth" in manifest ? manifest.auth.kind : undefined,
    package: "package" in manifest ? manifest.package : undefined,
    type: manifest.type,
    url: "url" in manifest ? manifest.url.replace(/\/+$/, "") : undefined,
  });
  return isEqual(way(a), way(b));
}

/** The slug for one more app of a service: its own, then -2, -3, and on. */
function nextFreeSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) {
    return base;
  }
  for (let n = 2; ; n += 1) {
    const slug = `${base}-${n}`;
    if (!taken.has(slug)) {
      return slug;
    }
  }
}

/**
 * Sets a site the directory does not list up as a web app at its origin,
 * named `name`, for Add on the site's own card: the same kind of app the
 * agent's `instrument app new --web` writes, waiting on a sign-in as one the
 * directory sets up on its site does. A web app already set up at that
 * origin is taken up again rather than joined by a second, and one the
 * person said no to waits on a sign-in again. The slug comes from the name,
 * clear of every slug the directory uses, so the app never reads as one of
 * its services.
 */
export async function setUpSite({
  name,
  url,
}: {
  name: string;
  url: string;
}): Promise<{ slug: AppSlug }> {
  const { origin } = new URL(url);
  const { apps: present, invalid } = await listApps();
  const already = present.find(
    (app) =>
      app.manifest.type === "web" &&
      URL.parse(app.manifest.url)?.origin === origin,
  );
  if (already) {
    if ((await readConnection(already.slug))?.status === "declined") {
      await recordConnection(already.slug, { status: "needs-sign-in" });
      await appChanged(already.slug);
    }
    return { slug: already.slug };
  }
  const manifest = AppManifestSchema.parse({ type: "web", url: origin });
  const taken = new Set([
    ...present.map((app) => String(app.slug)),
    ...invalid.map((app) => app.slug),
    ...getAppCatalog().map((entry) => entry.slug),
  ]);
  const slug = AppSlugSchema.parse(nextFreeSlug(siteSlugBase(name), taken));
  await writeApp({
    guide: guideSkeleton(manifest, undefined, slug),
    manifest,
    name,
    slug,
  });
  await recordConnection(slug, { status: "needs-sign-in" });
  await appChanged(slug);
  return { slug };
}

/** A slug from an app's name: lowercase letters and digits with hyphens between, or `site` for a name with none. */
function siteSlugBase(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, 48)
    .replaceAll(/^-+|-+$/g, "");
  return slug === "" ? "site" : slug;
}
