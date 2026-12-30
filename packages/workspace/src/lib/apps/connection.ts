import { type WorkspaceAppsConfig } from "../../types";
import {
  lapsedSignInOnSite,
  noSignInInBrowser,
  WEB_APP_NOT_SIGNED_IN,
  WEB_APP_UNCHECKED,
} from "../../model-text/commands/app-command";
import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME } from "@instrument-org/shared";

import { SyncedStoreBehindError } from "../synced-store/synced-store";
import { workspacePlaces } from "../workspace-places";
import { commandSignInFor } from "./command-sign-ins";
import { type AppEvent, appChanged, appListChanged } from "./changed";
import { catalogEntryForApp } from "./catalog";
import { splitWay } from "./app-ways";
import { endPendingSignIn } from "./pending-sign-ins";
import { noteSignInReplaced } from "./sign-in-watch";
import {
  type AppConnection,
  type SignInOpensIn,
  type SiteSeen,
} from "./connection-record";
import { type AppConnectionStatus } from "./connection-status";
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

export type {
  AppConnection,
  SignInEnd,
  SignInOpensIn,
  SiteSeen,
} from "./connection-record";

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
    site,
    web = false,
  }: {
    /** Whom it is signed in as here (`accountHere`). */
    account?: string;
    direct?: boolean;
    nextSteps?: boolean;
    /** A web app's address, where the browser keeps nothing for its sites (`webSignInStanding`). */
    noSignInAt?: string;
    site?: { slug: string; url: string };
    web?: boolean;
  } = {},
): string {
  const next = (step: string) => (nextSteps ? ` (${step})` : "");
  // A web app's sign-in may already be there, unsaid: the site says, unless
  // the browser has nothing for it.
  if (web && webSignInUnchecked(connection)) {
    if (!nextSteps) {
      return WEB_APP_UNCHECKED;
    }
    return noSignInAt === undefined
      ? WEB_APP_NOT_SIGNED_IN
      : `not signed in on this computer. ${noSignInInBrowser(noSignInAt)}`;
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
          nextSteps,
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
  apps: Pick<WorkspaceAppsConfig, "connections">,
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
  if (moved) {
    await recordConnection(apps, slug, (current) =>
      isConnected(current, before.value.manifestHash)
        ? { manifestHash: after.value.manifestHash, status: "connected" }
        : undefined,
    );
  }
  await recordAccount(apps, slug, account);
  return manifest;
}

/**
 * Drops the account this computer's connection was named with, for a key
 * just given, which may be another account's. A sign-in, or a key that
 * passed its test, drops it with the connection it records.
 */
export async function forgetAccount(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: AppSlug,
): Promise<void> {
  await recordAccount(apps, slug, undefined);
}

async function recordAccount(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: AppSlug,
  account: string | undefined,
): Promise<void> {
  const next = await apps.connections.change(slug, (current) =>
    current === undefined || current.account === account
      ? undefined
      : { ...current, account, updatedAt: Date.now() },
  );
  if (next !== undefined) {
    await publishStanding(slug, next);
  }
}

/**
 * Keeps what the user said of an app's key going to further addresses: one
 * turned down stays off the agent's list of things to ask for until it is
 * allowed. On this computer alone, where the key is, and nothing else of the
 * connection moves: the app works as it did either way.
 */
export async function recordHostsAnswered(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  hosts: string[],
  answer: "allowed" | "declined",
): Promise<void> {
  await apps.connections.change(slug, (current) => {
    if (current === undefined) {
      return undefined;
    }
    const others = (current.declinedHosts ?? []).filter(
      (host) => !hosts.includes(host),
    );
    const declined = answer === "declined" ? [...others, ...hosts] : others;
    return {
      ...current,
      declinedHosts: declined.length === 0 ? undefined : declined,
    };
  });
}

/**
 * Write a connection's standing, keeping what the patch does not name (the
 * account it was named with survives a later failed test), and tell the host
 * app so every list of apps re-reads. The sites a sign-in left cookies on,
 * and that it was read from its page, are the exception: they are only the
 * write that names them, so any other write, connected or not, leaves none.
 *
 * A patch that depends on the record as it stands is a function of it, which
 * answers undefined to leave the record alone, as for a test's result about a
 * sign-in the app no longer has (`watchSignIn`).
 *
 * Every way an app connects ends here, so this is where an app set up on
 * this computer joins the workspace's store, and where its service leaves
 * those the person meant to set up.
 */
export async function recordConnection(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  patch: ((current?: AppConnection) => ConnectionPatch) | ConnectionPatch,
): Promise<AppConnection>;
export async function recordConnection(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  patch: (current?: AppConnection) => ConnectionPatch | undefined,
): Promise<AppConnection | undefined>;
export async function recordConnection(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  patch:
    | ((current?: AppConnection) => ConnectionPatch | undefined)
    | ConnectionPatch,
): Promise<AppConnection | undefined> {
  const next = await apps.connections.change(slug, (current) => {
    const change = typeof patch === "function" ? patch(current) : patch;
    return change && patched(current, change);
  });
  if (next === undefined) {
    return undefined;
  }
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
  appListChanged();
  return next;
}

/** What a write of a connection changes, and the status it leaves. */
export type ConnectionPatch = Partial<Omit<AppConnection, "updatedAt">> & {
  status: AppConnectionStatus;
};

/** An app's record with `patch` written over it (`recordConnection`). */
function patched(
  current: AppConnection | undefined,
  patch: ConnectionPatch,
): AppConnection {
  return {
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
    looksSignedIn: patch.looksSignedIn,
    signInCookieSites: patch.signInCookieSites,
    status: patch.status,
    updatedAt: Date.now(),
  };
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
  apps: Pick<WorkspaceAppsConfig, "connections" | "forget">,
  name: string,
  { event = "disconnected" }: DisconnectOptions = {},
): Promise<void> {
  await clearStored(apps, name);
  await appChanged(apps, name, { event });
}

/**
 * Disconnects an app and every further way of it (`disconnectApp`), said
 * once. What is stored says which ways there are, so one whose setup cannot
 * be read, or is gone, is cleared too.
 */
export async function disconnectWholeApp(
  apps: WorkspaceAppsConfig,
  app: string,
  { event = "disconnected" }: DisconnectOptions = {},
): Promise<void> {
  const stored = await apps.storedFor();
  for (const name of new Set([app, ...stored.filter(isOf(app))])) {
    await clearStored(apps, name);
  }
  await appChanged(apps, app, { event });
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
export async function forgetRemovedApps(
  apps: WorkspaceAppsConfig,
): Promise<{ count: number; slug: string }[]> {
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
  const stored = await apps.storedFor();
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
          (isFirstLook || !(await givenBefore(apps, name, removal.at)))
        ) {
          continue;
        }
        await clearStored(apps, name);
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
  if (cleared.length > 0) {
    appListChanged();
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
async function givenBefore(
  apps: Pick<WorkspaceAppsConfig, "connections" | "getCredentials">,
  name: string,
  at: Date,
): Promise<boolean> {
  const connectedAt = (await apps.connections.get(name))?.connectedAt;
  const dates = (await apps.getCredentials(name)).map(({ savedAt }) => savedAt);
  if (dates.length === 0 || connectedAt !== undefined) {
    dates.push(connectedAt);
  }
  return dates.every((date) => date !== undefined && date < at.getTime());
}

/**
 * Takes away what this computer stores under a name, and what it published of
 * it. A sign-in under way ends with nothing kept, and a test or a call, begun
 * before or meanwhile, says nothing of the app once it ends.
 */
async function clearStored(
  apps: Pick<WorkspaceAppsConfig, "connections" | "forget">,
  name: string,
): Promise<void> {
  const { deviceId } = workspacePlaces();
  endPendingSignIn(name);
  noteSignInReplaced(name);
  try {
    await apps.forget(name);
  } finally {
    noteSignInReplaced(name);
  }
  await unpublishSignIn(apps, deviceId, name);
}

/**
 * Looks for removed apps to forget (`forgetRemovedApps`) now and whenever
 * the apps change, on any computer, one look at a time. Answers once the
 * first look has ended.
 */
export async function forgetAppsAsRemoved({
  apps,
  onError,
  onForgot,
}: {
  apps: WorkspaceAppsConfig;
  onError: (error: unknown) => void;
  onForgot: (forgot: { count: number; slug: string }[]) => void;
}): Promise<void> {
  let looking = Promise.resolve();
  const look = () => {
    looking = looking
      .then(async () => {
        const forgot = await forgetRemovedApps(apps);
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
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  manifest: AppManifest,
  texts: readonly string[],
): Promise<void> {
  await apps.connections.change(slug, (current) => {
    const known = current?.stepsTaken ?? [];
    const added = texts.filter((text) => !known.includes(text));
    return added.length === 0
      ? undefined
      : {
          ...(current ?? { status: startingStatus(manifest) }),
          stepsTaken: [...known, ...added],
          updatedAt: Date.now(),
        };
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
  apps: Pick<WorkspaceAppsConfig, "connections">,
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
    return recordSiteSeen(apps, app, {
      by,
      manifest: base.value.manifest,
      manifestHash: base.value.manifestHash,
      state,
    });
  }
  const site = { at: Date.now(), by, state };
  if (manifest.type === "web") {
    return state === "signed-in"
      ? recordConnection(apps, slug, (current) => ({
          // Signed in again since, perhaps as someone else.
          ...(current?.status === "connected" ? {} : { account: undefined }),
          connectedAt: Date.now(),
          manifestHash,
          ...(by === "chat" ? { seenSignedIn: true } : {}),
          site,
          status: "connected",
        }))
      : recordConnection(apps, slug, { site, status: "needs-sign-in" });
  }
  const next = await apps.connections.change(
    slug,
    (current): AppConnection => ({
      ...(current ?? { status: startingStatus(manifest) }),
      site,
      updatedAt: Date.now(),
    }),
  );
  appListChanged();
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
export async function publishAppSignIns(
  apps: Pick<WorkspaceAppsConfig, "connections">,
): Promise<void> {
  const places = workspacePlaces();
  for (const slug of await signInsPublishedBy(places.deviceId)) {
    await unpublishSignIn(apps, places.deviceId, slug);
  }
  const connections = await apps.connections.list();
  const { apps: present } = await listApps();
  for (const app of await withWays(present)) {
    let connection = connections[app.slug];
    if (repinConnection(app, connection) !== undefined) {
      connection = await apps.connections.change(app.slug, (current) =>
        repinConnection(app, current),
      );
      appListChanged();
    }
    if (connection !== undefined) {
      await publishStanding(app.slug, connection);
    }
  }
}

/**
 * A connected app's record moved onto its manifest's digest, where it holds
 * the digest an earlier build took of the same setup
 * (`earlierManifestHashes`), or undefined for any other: one pinned to a
 * setup edited since stays stale.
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
    : undefined;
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
  await publishSignIn(workspacePlaces().deviceId, slug, {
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
