import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import type { ServiceMark } from "@/electron-main/auth/page";
import { AUTH_CALLBACK_PATHS } from "@/electron-main/auth/routes";
import { getAuthServerPort } from "@/electron-main/auth/state";
import {
  directoryIconDataUri,
  directoryIconFor,
  iconDataUri,
} from "@/electron-main/lib/directory-icons";
import { lookOfIcon, measureIconLooks } from "@/electron-main/lib/icon-looks";
import { appConnectionStore } from "@/electron-main/stores/workspace/app-connections";
import {
  getAppCredentials,
  removeAppCredentials,
} from "@/electron-main/stores/workspace/app-credentials";
import {
  appOAuthStore,
  clearAppOAuth,
} from "@/electron-main/stores/workspace/app-oauth";
import { settleSignIn } from "@/electron-main/browser-view/history-intents";
import { settleConnection } from "@/electron-main/lib/app-connection";
import { APP_DOMAIN, PORTS } from "@instrument-org/shared";
import { platformApiOriginFromLegacy } from "@/shared/platform-api-server";
import { catalogEntryForApp } from "@instrument-org/workspace/electron";
import { type WorkspaceConfig } from "@instrument-org/workspace/workspace-host-protocol";
import {
  hostClient,
  isWorkspaceNotStarted,
} from "@/electron-main/lib/workspace-host-client";

// Whether the workspace has booted, so its apps can be read: the sign-in
// callback names an app by its manifest and runs outside any RPC context
// that would carry the config.
let appsReadable = false;

export function appsReady(): boolean {
  return appsReadable;
}

export function rememberAppsReady(): void {
  appsReadable = true;
}

const DEFAULT_PORT =
  process.env.NODE_ENV === "development"
    ? PORTS.authCallback.dev
    : PORTS.authCallback.prod;

/** Tell the window and the chat that a sign-in just went through. */
export async function announceConnected(slug: string) {
  const connection = await appConnectionStore.get(slug);
  await hostClient().internal.appStore.appChanged({
    happened: {
      ...(connection?.toolCount === undefined
        ? {}
        : { detail: `${connection.toolCount} tools` }),
      event: "connected",
    },
    slug,
  });
}

/** The app's own name for a note, falling back to the slug when the app is gone. */
export async function appName(slug: string): Promise<string> {
  const loaded = await hostClient().internal.appStore.loadApp({ slug });
  return loaded.app?.name ?? slug;
}

/**
 * The app's mark for the page a sign-in lands on: its own icon, else the
 * directory's for the service it reaches.
 */
export async function appMark(slug: string): Promise<ServiceMark | undefined> {
  const { appStore } = hostClient().internal;
  const { app } = await appStore.loadApp({ slug });
  if (app === undefined) {
    return undefined;
  }
  const { manifest } = app;
  const own = await appStore
    .findAppIcon({ slug: app.slug })
    .catch(() => undefined);
  if (own) {
    const bytes = Buffer.from(own.bytes);
    const { ink } = await lookOfIcon({ bytes, type: own.fileName });
    return { ink, src: iconDataUri(bytes, own.fileName) };
  }
  const entry = catalogEntryForApp(slug, manifest);
  return entry ? directoryMark(entry.slug) : undefined;
}

/** The directory's icon for a service, with its ink as measured when the icon was added. */
export async function directoryMark(
  slug: string,
): Promise<ServiceMark | undefined> {
  const [address, src] = await Promise.all([
    directoryIconFor(slug),
    directoryIconDataUri(slug),
  ]);
  if (address === undefined || src === undefined) {
    return undefined;
  }
  const looks = await measureIconLooks([address]);
  return { ink: looks[address]?.ink ?? null, src };
}

/**
 * The redirect URL a sign-in registers, built from the port the callback
 * server actually bound rather than the default it asks for: a second
 * running instance takes the default, and a sign-in sent back to it would
 * land on a server that knows nothing of the flow.
 */
export function appOAuthRedirectUrl(): string {
  return `http://127.0.0.1:${getAuthServerPort() ?? DEFAULT_PORT}${AUTH_CALLBACK_PATHS.app}`;
}

const STAGING_API_BASE_URL = `https://staging.api.${APP_DOMAIN}`;

/**
 * Where a vendor sends back a sign-in made with Instrument's own client for
 * `service`: our API's relay, which passes the browser on to the loopback
 * port the state names. The vendor takes only the https addresses registered
 * with it, so production and staging relay on the current domain, an API
 * named by its earlier domain's address relays on the current one, and an
 * API running on this machine borrows staging's relay.
 */
export function appOAuthRelayUrl(service: string): string {
  return `${relayApiBase()}/oauth/${service}/callback`;
}

/**
 * Where a sign-in made with Instrument's own client for `service` is redeemed
 * and refreshed when our API holds the client's secret: the same API as the
 * relay, since the vendor checks the code against the redirect it was sent to.
 */
export function appOAuthTokenUrl(service: string): string {
  return `${relayApiBase()}/oauth/${service}/token`;
}

function relayApiBase(): string {
  const api = URL.parse(platformApiBaseUrl());
  if (api?.protocol !== "https:") {
    return STAGING_API_BASE_URL;
  }
  return platformApiOriginFromLegacy(api.origin) ?? api.origin;
}

/**
 * What the workspace gets to keep about apps: the encrypted credential and
 * token stores, and the connection records.
 */
export function createAppsConfig(): WorkspaceConfig["apps"] {
  return {
    connections: appConnectionStore,
    disconnect: disconnectApp,
    getCredentials: (slug) => Promise.resolve(getAppCredentials(slug)),
    oauth: {
      redirectUrl: appOAuthRedirectUrl,
      relayRedirectUrl: appOAuthRelayUrl,
      relayTokenUrl: appOAuthTokenUrl,
      store: appOAuthStore,
    },
  };
}

/**
 * Take an app's key, tokens, and connection away, leaving the app set up,
 * and tell both the window and the chat.
 */
export async function disconnectApp(
  slug: string,
  {
    event = "disconnected",
  }: {
    /** Whether the app goes too, which the note to the chat says. */
    event?: "disconnected" | "removed";
  } = {},
): Promise<void> {
  removeAppCredentials(slug);
  clearAppOAuth(slug);
  await appConnectionStore.remove(slug);
  await hostClient().internal.appStore.appChanged({
    happened: { event },
    slug,
  });
}

/** How a sign-in that came back to the app callback ended, for its page. */
export type AppCallbackOutcome =
  | { opensIn: "app" | "external"; outcome: "connected"; slug: string }
  | { outcome: "declined"; slug: string }
  /** The service would not let Instrument connect, by its own rule. */
  | { outcome: "refused"; slug: string }
  /** The browser came back to a sign-in nobody was waiting for. */
  | { outcome: "expired" }
  | { error: string; outcome: "failed"; slug: string };

// What a vendor writes when the person on its page turned the sign-in
// down: the RFC's own words, and Microsoft's code for a declined consent.
const USER_DENIAL =
  /\bAADSTS65004\b|\buser (?:has )?(?:denied|declined|cancell?ed)\b|\bdenied by (?:the )?user\b|\bresource owner or authorization server denied\b/i;

// What a vendor writes when its own rule stops the account: a Microsoft
// AADSTS code, an administrator's consent or approval, a policy.
const VENDOR_POLICY =
  /\bAADSTS\d+|\badmin(?:istrator)?\b|\bpolicy\b|\bconsent\b|\bapproval\b|\borgani[sz]ation\b|\btenant\b|\bnot (?:allowed|permitted|authorized)\b|\bblocked\b/i;

/**
 * Whether an OAuth error the provider sent the browser back with is the user
 * turning the sign-in down on its page, or the service refusing the account.
 * Only `access_denied` with nothing but a denial in its description is the
 * user's doing; any other error, or a denial whose description names a
 * policy (an admin's consent, an AADSTS code), is the service's.
 */
export function signInRefusalOf({
  description,
  error,
}: {
  description: string | undefined;
  error: string;
}): "declined" | "refused" {
  if (error !== "access_denied") {
    return "refused";
  }
  if (description === undefined || description.trim() === "") {
    return "declined";
  }
  if (USER_DENIAL.test(description)) {
    return "declined";
  }
  return VENDOR_POLICY.test(description) ? "refused" : "declined";
}

/**
 * An update that did not go through, in place of `settleConnection`: the app
 * works as it did, so its connection and the chats hear nothing of it.
 */
async function settleUpdate(
  slug: string,
  outcome:
    | { ended?: "refused"; error: string; status: "failed" }
    | { status: "declined" },
): Promise<void> {
  const { appSignIns } = hostClient().internal;
  if (outcome.status === "declined") {
    await appSignIns.appUpdateEnded({ ended: "declined", slug });
    return;
  }
  await appSignIns.appUpdateEnded({
    ended: outcome.ended ?? "failed",
    error: outcome.error,
    slug,
  });
}

/**
 * Finish the parked sign-in an app's provider sent the browser back for: the
 * code becomes tokens and the app becomes connected; the user turning it down
 * on the provider's page is a decline, the same as "Not now" on the card;
 * and the service refusing the account is a failed sign-in whose next step
 * is the web. Either way the window and the chat hear of it.
 */
export async function receiveAppCallback(
  params: URLSearchParams,
): Promise<AppCallbackOutcome> {
  const code = params.get("code") ?? undefined;
  const state = params.get("state") ?? undefined;
  const oauthError = params.get("error") ?? undefined;
  const oauthErrorDescription = params.get("error_description") ?? undefined;
  const readable = appsReady();
  const host = startedHost();
  if (!host) {
    // Sign-ins wait only in a workspace that started, so none waits on this.
    return { outcome: "expired" };
  }
  const { appConnections, appSignIns } = host.internal;
  let pending;
  try {
    // Read before the flow is torn down, which forgets it.
    pending =
      state === undefined
        ? undefined
        : await appSignIns.pendingSignIn({ state });
  } catch (error) {
    if (isWorkspaceNotStarted(error)) {
      // No workspace answers, so no sign-in waits on this.
      return { outcome: "expired" };
    }
    throw error;
  }
  const slug = pending?.slug;
  const settle = pending?.isUpdate === true ? settleUpdate : settleConnection;
  // The sign-in's pages in the window's browser end with this one: where
  // the tab goes next is the person's own history again.
  if (slug !== undefined) {
    settleSignIn(slug);
  }
  if (state !== undefined && (oauthError !== undefined || code === undefined)) {
    // Denied, refused, or abandoned in the provider's page: the flow is torn
    // down.
    await appSignIns.cancelMcpOAuth({ state });
    if (slug === undefined || !readable) {
      return { outcome: "expired" };
    }
    if (oauthError === undefined) {
      // Neither a code nor an error: the service broke off the sign-in
      // without saying why, which is nothing the user said.
      const error = "The service sent the sign-in back without finishing it.";
      await settle(slug, { error, status: "failed" });
      return { error, outcome: "failed", slug };
    }
    if (
      signInRefusalOf({
        description: oauthErrorDescription,
        error: oauthError,
      }) === "refused"
    ) {
      await settle(slug, {
        ended: "refused",
        error: oauthErrorDescription
          ? `${oauthError}: ${oauthErrorDescription}`
          : oauthError,
        status: "failed",
      });
      return { outcome: "refused", slug };
    }
    await settle(slug, { status: "declined" });
    return { outcome: "declined", slug };
  }
  if (code === undefined || state === undefined) {
    return { outcome: "expired" };
  }
  const result = await appConnections.completeMcpOAuth({ code, state });
  // No flow was waiting for this state: an old tab, or a second visit that
  // read the sign-in still waiting before the first took it.
  if ("expired" in result) {
    return { outcome: "expired" };
  }
  if (result.error !== undefined) {
    if (slug === undefined) {
      return { outcome: "expired" };
    }
    if (readable) {
      await settle(slug, {
        error: result.error.message,
        status: "failed",
      });
    }
    return { error: result.error.message, outcome: "failed", slug };
  }
  if (readable) {
    await announceConnected(result.connected.slug);
  }
  return {
    opensIn: result.connected.opensIn,
    outcome: "connected",
    slug: result.connected.slug,
  };
}

/** The running workspace, or undefined before it started. */
function startedHost() {
  try {
    return hostClient();
  } catch (error) {
    if (isWorkspaceNotStarted(error)) {
      return undefined;
    }
    throw error;
  }
}
