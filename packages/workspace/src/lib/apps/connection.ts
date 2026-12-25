import {
  lapsedSignInOnSite,
  noSignInInBrowser,
  WEB_APP_NOT_SIGNED_IN,
  WEB_APP_UNCHECKED,
  WEB_APP_UNMARKED,
} from "../../model-text/commands/app-command";
import { SignInCookieSiteSchema } from "../../schemas/session/message-data-part";
import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME } from "@instrument-org/shared";
import { z } from "zod";

import { SyncedStoreBehindError } from "../synced-store/synced-store";
import { getWorkspaceConfig } from "../workspace-config";
import { commandSignInFor } from "./command-sign-ins";
import { type AppEvent, appChanged } from "./changed";
import { catalogEntryForApp } from "./catalog";
import { splitWay } from "./app-ways";
import {
  type AppConnectionStatus,
  AppConnectionStatusSchema,
} from "./connection-status";
import {
  type AppManifest,
  type AppSlug,
  AppSlugSchema,
  earlierManifestHashes,
} from "./manifest";
import {
  type AppRemoval,
  appsStore,
  dropServiceToSetUp,
  dropWaysLeftBehind,
  hasApp,
  isLocalApp,
  listApps,
  loadApp,
  markRemovalsHandled,
  publishSignIn,
  setAppAccount,
  markConnected,
  shareConnectedApp,
  signInsPublishedBy,
  unhandledRemovals,
  unpublishSignIn,
  withWays,
} from "./store";

export type { AppConnectionStatus };

/**
 * How a sign-in that started ended without connecting: the service refused
 * the account (a vendor policy, an admin's consent, a client it will not
 * take), or nobody came back before it lapsed, which leaves the app needing
 * its sign-in rather than failed. `canceled` is only in a record an earlier
 * build wrote: a sign-in the user stops now leaves no trace. A user who turned
 * the sign-in down is `declined`, not this.
 */
const SignInEndSchema = z.enum(["canceled", "expired", "refused"]);

export type SignInEnd = z.output<typeof SignInEndSchema>;

/** Where a sign-in's page was opened: the window's own browser, or the user's. */
const SignInOpensInSchema = z.enum(["app", "external"]);

export type SignInOpensIn = z.output<typeof SignInOpensInSchema>;

/**
 * What was last seen of the app's site in this computer's browser: signed in
 * or signed out, when, and whether the person said so (Connect on its page,
 * Done on its sign-in bar) or a chat opened the site and saw it. Nothing in
 * the app sees a session, so this is the last word anyone gave, not a check.
 */
const SiteSeenSchema = z.object({
  at: z.number(),
  by: z.enum(["chat", "person"]),
  state: z.enum(["signed-in", "signed-out"]),
});

export type SiteSeen = z.output<typeof SiteSeenSchema>;

export const AppConnectionSchema = z.object({
  /**
   * Whom this computer's sign-in or key belongs to: named by the service, a
   * chat or the user, and dropped by the next sign-in or key, which may be
   * another account's (`accountHere`).
   */
  account: z.string().optional(),
  /**
   * The manifest the user allowed to run on this machine, for a local app.
   * Approval is of a package and its arguments, so a manifest edited after it
   * was given is not what was agreed to, and the app asks again.
   */
  approvedManifestHash: z.string().optional(),
  connectedAt: z.number().optional(),
  /**
   * Further addresses of the service the user turned down sending the app's
   * key to, so the agent does not ask for them again on its own.
   */
  declinedHosts: z.array(z.string()).optional(),
  /** For a failed sign-in, how it ended, when that was more than an error. */
  ended: SignInEndSchema.optional(),
  /** Why the last test failed, for the card and the page. */
  error: z.string().optional(),
  /** Whether the last test failed because the service refused the stored key. */
  keyRefused: z.boolean().optional(),
  /**
   * Where the app's own sign-in last went through. Absent for one that went
   * through before this was recorded.
   */
  signedInFrom: SignInOpensInSchema.optional(),
  /**
   * For the last sign-in made in the window's browser, the other sites whose
   * pages it loaded that set or changed cookies there while it was under
   * way, each with how many: the sites alone, never a cookie.
   */
  signInCookieSites: z.array(SignInCookieSiteSchema).optional(),
  /**
   * The manifest that passed. A manifest edited since is not the one that was
   * tested, and a call refuses until it is tested again: this is what keeps
   * enablement out of the agent's hands while the manifest stays in them.
   */
  manifestHash: z.string().optional(),
  /**
   * For a web app, that the agent saw its site load signed in on this
   * computer and recorded it, where the user never pressed Done on a card.
   */
  seenSignedIn: z.literal(true).optional(),
  site: SiteSeenSchema.optional(),
  status: AppConnectionStatusSchema,
  /**
   * The steps with no check that the person said they took, each by its
   * text, so a step the directory rewords is asked again.
   */
  stepsTaken: z.array(z.string()).optional(),
  toolCount: z.number().optional(),
  updatedAt: z.number(),
});

export type AppConnection = z.output<typeof AppConnectionSchema>;

/** The host app's record of every connection, keyed by slug, outside every mount. */
export interface AppConnectionStore {
  get: (slug: string) => Promise<AppConnection | undefined>;
  list: () => Promise<Record<string, AppConnection>>;
  remove: (slug: string) => Promise<void>;
  set: (slug: string, connection: AppConnection) => Promise<void>;
}

/** A web app's connection that records no sign-in on this computer: the site may still be signed in. */
export function webSignInUnchecked(
  connection: AppConnection | undefined,
): boolean {
  return !connection || connection.status === "needs-sign-in";
}

/**
 * A line for a listing: the status in words, with the account when known and,
 * for an app with a sign-in of its own (`direct`), where that went through.
 * Without `nextSteps` it says only where the app stands, for the context every
 * chat starts with: a step there is one more thing to do in a chat about
 * something else, and what a web app not checked here may mean is said once
 * under that list rather than on each row. `site` is where an app with a sign-in of its own is used
 * on the web, which stands in for a sign-in that lapsed.
 */
export function describeConnection(
  connection: AppConnection | undefined,
  manifestHash: string,
  {
    account,
    direct = false,
    nextSteps = true,
    noSignInAt,
    role = "chat",
    site,
    web = false,
  }: {
    /** Whom it is signed in as here (`accountHere`). */
    account?: string;
    direct?: boolean;
    nextSteps?: boolean;
    /** A web app's address, where the browser keeps nothing for its sites (`webSignInStanding`). */
    noSignInAt?: string;
    role?: "chat" | "task";
    site?: { slug: string; url: string };
    web?: boolean;
  } = {},
): string {
  // What to run next, for the chat alone: a task neither tests nor connects.
  const next = (step: string) =>
    nextSteps && role === "chat" ? ` (${step})` : "";
  // A web app's sign-in may already be there, unsaid: the site says, unless
  // the browser has nothing for it.
  if (web && webSignInUnchecked(connection)) {
    if (nextSteps && role === "chat") {
      return noSignInAt === undefined
        ? WEB_APP_NOT_SIGNED_IN
        : `not signed in on this computer. ${noSignInInBrowser(noSignInAt)}`;
    }
    return nextSteps ? WEB_APP_UNMARKED : WEB_APP_UNCHECKED;
  }
  if (!connection) {
    return `not connected${next("run `instrument app test`")}`;
  }
  switch (connection.status) {
    case "connected": {
      const who = account === undefined ? "" : ` as ${account}`;
      const tools =
        connection.toolCount === undefined
          ? ""
          : `, ${connection.toolCount} tools`;
      return connection.manifestHash === manifestHash
        ? `connected${who}${direct ? signedInWords(connection.signedInFrom) : ""}${tools}`
        : `connected, but the manifest changed since it was tested${next("run `instrument app test`")}`;
    }
    case "declined": {
      return "declined by the user; ask again only if they bring it up";
    }
    case "failed": {
      return `failed${connection.error ? `: ${connection.error}` : ""}`;
    }
    case "needs-approval": {
      return `needs the user to allow its server to run on this machine${next(TOOL_NAMES.connectApp)}`;
    }
    case "needs-key": {
      return `needs a key from the user${next(TOOL_NAMES.connectApp)}`;
    }
    case "needs-sign-in": {
      // A sign-in that lapsed, where the site may still be signed in: a
      // site seen signed out leaves only the sign-in.
      if (
        site !== undefined &&
        connection.connectedAt !== undefined &&
        connection.site?.state !== "signed-out"
      ) {
        return lapsedSignInOnSite({
          nextSteps: nextSteps && role === "chat",
          seen: connection.site?.state,
          site: site.url,
          slug: site.slug,
        });
      }
      return `needs the user to sign in${next(TOOL_NAMES.connectApp)}`;
    }
    case "needs-steps": {
      return `needs the user to finish its steps on this computer${next(TOOL_NAMES.connectApp)}`;
    }
  }
}

function signedInWords(from: SignInOpensIn | undefined): string {
  switch (from) {
    case "app": {
      return `, signed in from ${APP_NAME}'s browser`;
    }
    case "external": {
      return ", signed in from the user's own browser";
    }
    case undefined: {
      return "";
    }
  }
}

/** Whether a call may go through: connected, on the manifest that was tested. */
export function isConnected(
  connection: AppConnection | undefined,
  manifestHash: string,
): boolean {
  return (
    connection?.status === "connected" &&
    connection.manifestHash === manifestHash
  );
}

/**
 * Names the account an app is signed in as, or clears the name, in the
 * workspace's setup (`setAppAccount`) and in this computer's connection,
 * which is what says whom it is signed in as here. Naming one can move a web app to the directory's
 * address for that account, which changes the manifest's hash, so a
 * connection pinned to the manifest before the move is pinned to it after:
 * the directory chose the address, not the agent.
 */
export async function nameAppAccount(
  slug: AppSlug,
  account: string | undefined,
): Promise<AppManifest> {
  const before = await loadApp(slug);
  const manifest = await setAppAccount(slug, account);
  const after = await loadApp(slug);
  if (before.isErr() || after.isErr()) {
    return manifest;
  }
  const moved = after.value.manifestHash !== before.value.manifestHash;
  if (
    moved &&
    isConnected(await readConnection(slug), before.value.manifestHash)
  ) {
    await recordConnection(slug, {
      manifestHash: after.value.manifestHash,
      status: "connected",
    });
  }
  await recordAccount(slug, account);
  return manifest;
}

/**
 * Drops the account this computer's connection was named with, for a key
 * just given, which may be another account's, taking the one the service
 * says the key is for where its test has answered that. A sign-in drops it
 * with the connection it records.
 */
export async function forgetAccount(
  slug: AppSlug,
  answered?: string,
): Promise<void> {
  await recordAccount(slug, answered);
}

async function recordAccount(
  slug: AppSlug,
  account: string | undefined,
): Promise<void> {
  const { connections } = getWorkspaceConfig().apps;
  const current = await connections.get(slug);
  if (current === undefined || current.account === account) {
    return;
  }
  const next = { ...current, account, updatedAt: Date.now() };
  await connections.set(slug, next);
  await publishStanding(slug, next);
}

/**
 * Keeps what the user said of an app's key going to further addresses: one
 * turned down stays off the agent's list of things to ask for until it is
 * allowed. On this computer alone, where the key is, and nothing else of the
 * connection moves: the app works as it did either way.
 */
export async function recordHostsAnswered(
  slug: string,
  hosts: string[],
  answer: "allowed" | "declined",
): Promise<void> {
  const { connections } = getWorkspaceConfig().apps;
  const current = await connections.get(slug);
  if (current === undefined) {
    return;
  }
  const others = (current.declinedHosts ?? []).filter(
    (host) => !hosts.includes(host),
  );
  const declined = answer === "declined" ? [...others, ...hosts] : others;
  await connections.set(slug, {
    ...current,
    declinedHosts: declined.length === 0 ? undefined : declined,
  });
}

export async function readConnection(
  slug: string,
): Promise<AppConnection | undefined> {
  return getWorkspaceConfig().apps.connections.get(slug);
}

/**
 * Write a connection's standing, keeping what the patch does not name (the
 * account it was named with survives a later failed test), and tell the host
 * app so every list of apps re-reads. The sites a sign-in left cookies on are
 * the exception: they are only the write that names them, so any other
 * write, connected or not, leaves none.
 *
 * Every way an app connects ends here, so this is where an app set up on
 * this computer joins the workspace's store, and where its service leaves
 * those the person meant to set up.
 */
export async function recordConnection(
  slug: string,
  patch: Partial<Omit<AppConnection, "updatedAt">> & {
    status: AppConnectionStatus;
  },
): Promise<AppConnection> {
  const { apps } = getWorkspaceConfig();
  const current = await apps.connections.get(slug);
  const next: AppConnection = {
    ...current,
    ...patch,
    // A record that is no longer connected drops the hash: a later connected
    // record has to earn it again.
    ...(patch.status === "connected"
      ? {}
      : {
          error: patch.error,
          manifestHash: undefined,
          seenSignedIn: undefined,
        }),
    ended: patch.ended,
    keyRefused: patch.keyRefused,
    signInCookieSites: patch.signInCookieSites,
    status: patch.status,
    updatedAt: Date.now(),
  };
  await apps.connections.set(slug, next);
  const appSlug = AppSlugSchema.safeParse(slug);
  if (appSlug.success && next.status === "connected") {
    await shareConnectedApp(appSlug.data);
    const loaded = await loadApp(appSlug.data);
    const service = loaded.isOk()
      ? catalogEntryForApp(appSlug.data, loaded.value.manifest)?.slug
      : undefined;
    if (service !== undefined) {
      await dropServiceToSetUp(service);
    }
  }
  await publishStanding(slug, next);
  await appChanged(slug);
  return next;
}

/** Whether an app goes too, which the note to the chat says. */
interface DisconnectOptions {
  event?: Extract<AppEvent, "disconnected" | "removed">;
}

/**
 * Takes the key, tokens and connection of an app, or of one of its further
 * ways, away on this computer, and nothing kept under another name of the
 * app; leaves it set up, takes back what the workspace's other computers
 * read of it, and tells the window and the chat.
 */
export async function disconnectApp(
  name: string,
  { event = "disconnected" }: DisconnectOptions = {},
): Promise<void> {
  await clearStored(name);
  await appChanged(name, { event });
}

/**
 * Disconnects an app and every further way of it (`disconnectApp`), said
 * once. What is stored says which ways there are, so one whose setup cannot
 * be read, or is gone, is cleared too.
 */
export async function disconnectWholeApp(
  app: string,
  { event = "disconnected" }: DisconnectOptions = {},
): Promise<void> {
  const stored = await getWorkspaceConfig().apps.storedFor();
  for (const name of new Set([app, ...stored.filter(isOf(app))])) {
    await clearStored(name);
  }
  await appChanged(app, { event });
}

/** Whether a name is the one given, or a way of it where that is an app's. */
function isOf(removed: string): (name: string) => boolean {
  return (name) => name === removed || splitWay(name).app === removed;
}

/**
 * Clears what this computer still stores for apps, and ways of apps, that
 * any computer has taken out of the workspace: the keys, tokens and
 * connections under each one's slug and its ways', which the computer that
 * removed it could not reach. Without this, setting the service up again
 * under the same slug would take them up again.
 *
 * It acts only on a removal the workspace's store has read, each once on
 * this computer, and only once the store has read every other computer's
 * file as it stands; an app that is merely not there clears nothing. Of an
 * app that is there again, only what was given before the removal goes, and
 * what has no date stays. The first look on a computer clears nothing of an
 * app that is there, so no update signs anyone out.
 *
 * Answers the slugs it cleared something for, with how many names each had.
 */
export async function forgetRemovedApps(): Promise<
  { count: number; slug: string }[]
> {
  const before = await unhandledRemovals();
  if (before.removals.length === 0 && !before.isFirstLook) {
    return [];
  }
  try {
    await (await appsStore()).caughtUp();
  } catch (error) {
    if (error instanceof SyncedStoreBehindError) {
      return [];
    }
    throw error;
  }
  const { isFirstLook, removals } = await unhandledRemovals();
  const stored = await getWorkspaceConfig().apps.storedFor();
  const handled: AppRemoval[] = [];
  const cleared: { count: number; slug: string }[] = [];
  const failures: unknown[] = [];
  for (const removal of removals) {
    const { slug } = removal;
    try {
      let count = 0;
      for (const name of stored.filter(isOf(slug))) {
        // Asked right before each is cleared: the app may have been set up
        // again, and given a key, while the ones before it were.
        if (
          (await hasApp(slug)) &&
          (isFirstLook || !(await givenBefore(name, removal.at)))
        ) {
          continue;
        }
        await clearStored(name);
        count += 1;
      }
      handled.push(removal);
      if (count > 0) {
        cleared.push({ count, slug });
      }
    } catch (error) {
      // Left for the next look, without holding up the rest.
      failures.push(error);
    }
  }
  await markRemovalsHandled(handled);
  await dropWaysLeftBehind();
  for (const { slug } of cleared) {
    await appChanged(slug);
  }
  if (failures.length > 0) {
    throw failures[0];
  }
  return cleared;
}

/**
 * Whether everything stored under a name was given before `at`: each key by
 * when it was saved, and a sign-in by when it connected the app. False where
 * anything has no date.
 */
async function givenBefore(name: string, at: Date): Promise<boolean> {
  const { apps } = getWorkspaceConfig();
  const connectedAt = (await apps.connections.get(name))?.connectedAt;
  const dates = (await apps.getCredentials(name)).map(({ savedAt }) => savedAt);
  if (dates.length === 0 || connectedAt !== undefined) {
    dates.push(connectedAt);
  }
  return dates.every((date) => date !== undefined && date < at.getTime());
}

/** Takes away what this computer stores under a name, and what it published of it. */
async function clearStored(name: string): Promise<void> {
  const { apps, deviceId } = getWorkspaceConfig();
  await apps.forget(name);
  await unpublishSignIn(deviceId, name);
}

/**
 * Looks for removed apps to forget (`forgetRemovedApps`) now and whenever
 * the apps change, on any computer, one look at a time. Answers once the
 * first look has ended.
 */
export async function forgetAppsAsRemoved({
  onError,
  onForgot,
}: {
  onError: (error: unknown) => void;
  onForgot: (forgot: { count: number; slug: string }[]) => void;
}): Promise<void> {
  let looking = Promise.resolve();
  const look = () => {
    looking = looking
      .then(async () => {
        const forgot = await forgetRemovedApps();
        if (forgot.length > 0) {
          onForgot(forgot);
        }
      })
      .catch(onError);
    return looking;
  };
  (await appsStore()).subscribe(() => void look());
  await look();
}

/**
 * Records the steps with no check that the person took, leaving how the app
 * stands as it is. An app with no record on this computer gets the one a new
 * app of its kind starts with.
 */
export async function recordStepsTaken(
  slug: string,
  manifest: AppManifest,
  texts: readonly string[],
): Promise<void> {
  const { apps } = getWorkspaceConfig();
  const current = await apps.connections.get(slug);
  const known = current?.stepsTaken ?? [];
  const added = texts.filter((text) => !known.includes(text));
  if (added.length === 0) {
    return;
  }
  await apps.connections.set(slug, {
    ...(current ?? { status: startingStatus(manifest) }),
    stepsTaken: [...known, ...added],
    updatedAt: Date.now(),
  });
}

/**
 * Records what was seen of an app's site, leaving how the app connects as it
 * is. For a web app the site is the connection: seen signed in connects it,
 * as Done on its sign-in bar does, and seen signed out sets it back to
 * waiting on a sign-in, so a card can ask for one. An app with no record on
 * this computer gets the one a new app of its kind starts with. What is seen
 * under the name of a further way is its app's, which has the one site.
 */
export async function recordSiteSeen(
  slug: string,
  {
    by,
    manifest,
    manifestHash,
    state,
  }: {
    by: SiteSeen["by"];
    manifest: AppManifest;
    manifestHash: string;
    state: SiteSeen["state"];
  },
): Promise<AppConnection> {
  const { app, way } = splitWay(slug);
  const base = way === undefined ? undefined : await loadApp(app);
  if (base?.isOk()) {
    return recordSiteSeen(app, {
      by,
      manifest: base.value.manifest,
      manifestHash: base.value.manifestHash,
      state,
    });
  }
  const site = { at: Date.now(), by, state };
  if (manifest.type === "web") {
    const was = await readConnection(slug);
    return state === "signed-in"
      ? recordConnection(slug, {
          // Signed in again since, perhaps as someone else.
          ...(was?.status === "connected" ? {} : { account: undefined }),
          connectedAt: Date.now(),
          manifestHash,
          ...(by === "chat" ? { seenSignedIn: true } : {}),
          site,
          status: "connected",
        })
      : recordConnection(slug, { site, status: "needs-sign-in" });
  }
  const current = await readConnection(slug);
  const next: AppConnection = {
    ...(current ?? { status: startingStatus(manifest) }),
    site,
    updatedAt: Date.now(),
  };
  await getWorkspaceConfig().apps.connections.set(slug, next);
  await appChanged(slug);
  return next;
}

/** Where an app of this kind stands before anything connects it. */
function startingStatus(manifest: AppManifest): AppConnectionStatus {
  if (manifest.type === "mcp-local") {
    return "needs-approval";
  }
  if (manifest.type === "cli") {
    return commandSignInFor(manifest) === undefined
      ? "needs-steps"
      : "needs-approval";
  }
  if (manifest.type === "web" || manifest.auth.kind === "oauth") {
    return "needs-sign-in";
  }
  return "needs-key";
}

/**
 * Writes where every app in the store, and every further way of one, stands
 * on this computer, for the other computers to read: at launch, since a
 * record written by a build before this one was never published. A
 * connection an earlier build recorded is moved onto its manifest's digest
 * first (`repinConnection`), and what this computer published of an app it
 * has no connection record for is taken back, which an earlier build's
 * disconnect left there.
 */
export async function publishAppSignIns(): Promise<void> {
  const config = getWorkspaceConfig();
  for (const slug of await signInsPublishedBy(config.deviceId)) {
    await unpublishSignIn(config.deviceId, slug);
  }
  const connections = await config.apps.connections.list();
  const { apps } = await listApps();
  for (const app of await withWays(apps)) {
    const connection = repinConnection(app, connections[app.slug]);
    if (connection === undefined) {
      continue;
    }
    if (connection !== connections[app.slug]) {
      await config.apps.connections.set(app.slug, connection);
      await appChanged(app.slug);
    }
    await publishStanding(app.slug, connection);
  }
}

/**
 * A connected app's record moved onto its manifest's digest, where it holds
 * the digest an earlier build took of the same setup
 * (`earlierManifestHashes`). Any other record comes back as it was: one
 * pinned to a setup edited since stays stale.
 */
function repinConnection(
  app: { manifest: AppManifest; manifestHash: string },
  connection: AppConnection | undefined,
): AppConnection | undefined {
  return connection?.status === "connected" &&
    connection.manifestHash !== undefined &&
    connection.manifestHash !== app.manifestHash &&
    earlierManifestHashes(app.manifest).includes(connection.manifestHash)
    ? { ...connection, manifestHash: app.manifestHash }
    : connection;
}

/**
 * Publishes where the app stands here, for an app in the workspace's store:
 * one still this computer's alone is nothing the others have.
 */
async function publishStanding(
  slug: string,
  connection: AppConnection,
): Promise<void> {
  const appSlug = AppSlugSchema.safeParse(slug);
  if (appSlug.success && (await isLocalApp(appSlug.data))) {
    return;
  }
  await publishSignIn(getWorkspaceConfig().deviceId, slug, {
    ...(connection.account === undefined
      ? {}
      : { account: connection.account }),
    ...(connection.manifestHash === undefined
      ? {}
      : { manifestHash: connection.manifestHash }),
    status: connection.status,
    updatedAt: connection.updatedAt,
  });
  if (appSlug.success && connection.status === "connected") {
    await markConnected(appSlug.data);
  }
}
