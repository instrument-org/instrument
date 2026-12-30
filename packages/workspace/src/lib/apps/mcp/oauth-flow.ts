import { TOOL_NAMES } from "../../../tools/name";
import { APP_NAME } from "@instrument-org/shared";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { err, ok, type Result } from "neverthrow";
import { noop } from "radashi";

import { APP_COMMAND } from "../../../model-text/commands/app-command";
import { type WorkspaceAppsConfig } from "../../../types";
import { report } from "../../reporter";
import {
  performSignedInRequest,
  redeemApiSignIn,
  startApiSignIn,
} from "../api-oauth";
import {
  catalogApiSignInClient,
  catalogEndpointNeedsClient,
  catalogEntryForApp,
} from "../catalog";
import { appChanged } from "../changed";
import {
  recordConnection,
  type SignInEnd,
  type SignInOpensIn,
} from "../connection";
import { type ApiAppManifest, type McpAppManifest } from "../manifest";
import { pointsElsewhereMessage } from "../credential-origin";
import { boundTo, credentialOrigin } from "../origin-bound";
import { beginPendingSignIn, endPendingSignIn } from "../pending-sign-ins";
import {
  type SignInPage,
  type SignInService,
  signInState,
} from "../sign-in-pages";
import { noteSignInReplaced, watchSignIn } from "../sign-in-watch";
import { findAppIcon } from "../icon";
import { loadApp } from "../store";
import { runAppTest } from "../test-app";
import { describeMcpFailure, type McpConnectionError } from "./client";
import { fetchForMcp } from "./fetch";
import { type RegistrationRefusal, watchRegistration } from "./registration";
import {
  createMcpOAuthProvider,
  mcpSignInClient,
  type McpOAuthStore,
  storeForRefresh,
} from "./oauth-provider";

/**
 * An app's sign-in with OAuth, from the press that starts it to the page the
 * browser lands on. Main shows the pages (`SignInPages`); the rest is here,
 * in memory: nothing of a sign-in under way is written anywhere, so one the
 * process ends under is over.
 *
 *   start -> the authorization page's address -> the user approves
 *         -> the browser comes back to main -> the code becomes tokens
 *
 * For an MCP app the SDK does the discovery, the client registration (no app
 * setup for servers that support it), PKCE, and the token exchange and
 * refresh. An API app (`type: "api"`, `auth.kind: "oauth"`) signs in with
 * the client the directory has for its service (`api-oauth.ts`), and its own
 * test is what connects it.
 *
 * An app has one sign-in under way at a time: starting another, stopping it,
 * or disconnecting the app ends it (`pending-sign-ins.ts`), and one that
 * ended keeps no tokens, however far it was.
 */
interface SignIn {
  apps: WorkspaceAppsConfig;
  /** Whether it still stands: false once it is over, or, with its tokens kept, once the app has another sign-in or none. */
  isStill: () => boolean;
  opensIn: SignInOpensIn;
  /** Its tokens are kept, so from here on it stands as long as they do. */
  kept: () => void;
  slug: string;
}

/** A sign-in whose authorization page has an address, and what goes on with it once the browser is back. */
interface Prepared {
  authorizationUrl: string;
  /**
   * Redeems the code the browser came back with, keeping the tokens where the
   * sign-in still stands. Fails without redeeming it where the browser came
   * back from another service than the one it was sent to, by the `iss` a
   * service names itself with (`cameBackFrom`).
   */
  exchange: (code: string, iss: string | undefined) => Promise<void>;
  /** Uses the app with the tokens just kept, which connects it: what it found, or why it could not be used. */
  tryApp: () => Promise<Result<{ toolCount?: number }, SignInFailure>>;
}

/** A sign-in being prepared. */
interface Preparing {
  callbackAddress: string;
  id: string;
  oauth: NonNullable<WorkspaceAppsConfig["oauth"]>;
  /** The address the person was shown the sign-in is to. */
  origin: string;
  signIn: SignIn;
  slug: string;
}

/** How starting a sign-in ended. */
export type SignInStart =
  /** The sign-in the app already has still works, so it is connected. */
  | { kind: "connected" }
  /** Stopped, replaced by a newer one, or its app disconnected, before it had a page to show. */
  | { kind: "ended" }
  | { authorizationUrl: string; kind: "started" };

/**
 * Why a sign-in could not be finished. `ended` where it is over: stopped,
 * replaced, or its app disconnected or signed in again, before it connected
 * the app.
 */
type SignInFailure = McpConnectionError | { message: string; reason: "ended" };

const SIGN_IN_ENDED: SignInFailure = {
  message: "The app was disconnected or signed in again meanwhile.",
  reason: "ended",
};

// A sign-in the user never finishes (closed the tab, walked away) would
// otherwise leave the chat waiting on it. One lapses after this long, and
// the chat hears that it did.
const SIGN_IN_TTL_MS = 10 * 60 * 1000;

// How long an API app's sign-in waits on the request that says whether the
// sign-in it already has still works.
const API_PROBE_TIMEOUT_MS = 30_000;

/**
 * Starts a sign-in to an app and answers the authorization page's address,
 * which the window that asked opens: only it knows where. One that can't
 * start is recorded as a failed sign-in, which the chat hears. Fails where
 * its tokens couldn't be saved, before any page opens.
 */
export async function startSignIn({
  apps,
  lapseMs = SIGN_IN_TTL_MS,
  opensIn,
  origin,
  slug,
}: {
  apps: WorkspaceAppsConfig;
  /** How long the sign-in waits for the browser before it lapses. */
  lapseMs?: number;
  opensIn: SignInOpensIn;
  /** The address the person was shown the sign-in is to: an app set up for another starts none. */
  origin: string;
  slug: string;
}): Promise<Result<SignInStart, McpConnectionError>> {
  const { oauth } = apps;
  if (oauth === undefined) {
    throw new Error("Sign-in is not available in this context.");
  }
  const pending = beginPendingSignIn(slug);
  // Main listens until the sign-in is over, whichever way.
  const listening = new AbortController();
  pending.over.addEventListener("abort", () => listening.abort(), {
    once: true,
  });
  const id = crypto.randomUUID();
  const signIn: SignIn = {
    apps,
    isStill: () => !pending.over.aborted,
    kept: () => {
      noteSignInReplaced(slug);
      signIn.isStill = watchSignIn(slug);
      pending.settled();
    },
    opensIn,
    slug,
  };
  let isWaiting = false;
  try {
    const heard = (await oauth.pages.listen({ id }, listening.signal))[
      Symbol.asyncIterator
    ]();
    const first = await heard.next();
    if (first.done || !("callbackAddress" in first.value)) {
      throw new Error("The sign-in callback server isn't listening");
    }
    const prepared = await prepare({
      callbackAddress: first.value.callbackAddress,
      id,
      oauth,
      origin,
      signIn,
      slug,
    });
    if (!signIn.isStill()) {
      return ok({ kind: "ended" });
    }
    if (prepared.isErr()) {
      await recordFailed(signIn, {
        ...(prepared.error.reason === "client-refused" && { ended: "refused" }),
        error: prepared.error.message,
      });
      return err(prepared.error);
    }
    if (prepared.value === "connected") {
      await sayConnected(signIn);
      return ok({ kind: "connected" });
    }
    const page = prepared.value;
    const { authorizationUrl } = page;
    await oauth.store.requireSavable();
    if (opensIn === "app") {
      await oauth.pages.expectPage({ address: authorizationUrl, id });
    }
    if (!signIn.isStill()) {
      return ok({ kind: "ended" });
    }
    isWaiting = true;
    const lapse = setTimeout(() => {
      if (signIn.isStill()) {
        endPendingSignIn(slug);
        void lapsed(signIn).catch(report);
      }
    }, lapseMs);
    // A sign-in left open never holds the process up.
    lapse.unref();
    void (async () => {
      const back = await heard.next();
      clearTimeout(lapse);
      if (!back.done && "returned" in back.value) {
        await oauth.pages.end(
          id,
          await finish(signIn, page, back.value.returned),
        );
      }
    })()
      .catch((error: unknown) => {
        // What was being read or shown when it ended, or main with it.
        if (!listening.signal.aborted) {
          report(error);
        }
      })
      .finally(() => {
        clearTimeout(lapse);
        pending.settled();
        listening.abort();
      });
    return ok({ authorizationUrl, kind: "started" });
  } catch (error) {
    if (pending.over.aborted) {
      return ok({ kind: "ended" });
    }
    throw error;
  } finally {
    if (!isWaiting) {
      pending.settled();
      listening.abort();
    }
  }
}

/** Stops the sign-in an app has under way, which puts it back to needing one, and answers whether it had one. */
export async function stopSignIn(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
): Promise<boolean> {
  if (!endPendingSignIn(slug)) {
    return false;
  }
  await recordConnection(apps, slug, { status: "needs-sign-in" });
  return true;
}

/** Works out the app's sign-in: that the one it has still works, or the authorization page of a new one. */
async function prepare(
  preparing: Preparing,
): Promise<Result<"connected" | Prepared, McpConnectionError>> {
  const { slug } = preparing;
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    return err({ message: loaded.error.message, reason: "connect" });
  }
  const { manifest, manifestHash } = loaded.value;
  if (credentialOrigin(manifest) !== preparing.origin) {
    return err({
      message: pointsElsewhereMessage(manifest, preparing.origin),
      reason: "connect",
    });
  }
  if (manifest.type === "api" && manifest.auth.kind === "oauth") {
    return prepareApi(preparing, manifest, manifestHash);
  }
  if (manifest.type === "mcp" && manifest.auth.kind === "oauth") {
    return prepareMcp(preparing, manifest, manifestHash);
  }
  return err({
    message: `App "${slug}" does not sign in with OAuth.`,
    reason: "connect",
  });
}

async function prepareMcp(
  { callbackAddress, id, oauth, signIn, slug }: Preparing,
  manifest: McpAppManifest,
  manifestHash: string,
): Promise<Result<"connected" | Prepared, McpConnectionError>> {
  // An app set up from an older directory can point at a server the
  // directory now knows registers no client on the spot, which no attempt
  // here can get past.
  if (catalogEndpointNeedsClient(manifest.url)) {
    return err({
      message: `Could not start sign-in for "${slug}": ${manifest.url} signs in only with a client registered with its vendor ahead of time, which ${APP_NAME} does not have, so this sign-in cannot start. Set the app up the way \`${APP_COMMAND.name} catalog\` says for the service.`,
      reason: "client-refused",
    });
  }

  // The SDK asks for the browser while `connect` runs, before it throws for
  // the authorization it now waits on. A holder object so control-flow
  // analysis does not narrow the value to the literal it started as.
  const opened: { url?: string } = {};
  const origin = new URL(manifest.url).origin;
  const { relayedToPort, ...client } = mcpSignInClient({
    loopbackRedirectUrl: callbackAddress,
    relayRedirectUrl: oauth.relayRedirectUrl,
    relayTokenUrl: oauth.relayTokenUrl,
    serverUrl: manifest.url,
  });
  const scope =
    (manifest.auth.kind === "oauth" ? manifest.auth.scope : undefined) ??
    client.scope;
  // What a sign-in that is over goes on to write would be over the app's
  // newer one, or an app that was disconnected.
  let isExchanging = false;
  const refreshing = storeForRefresh(oauth.store);
  const store: McpOAuthStore = {
    ...refreshing,
    clearClientInformation: (name) =>
      oauth.store.clearClientInformation(name, () => signIn.isStill()),
    saveClientInformation: (name, info) =>
      oauth.store.saveClientInformation(name, info, () => signIn.isStill()),
    saveTokens: (name, tokens) =>
      isExchanging
        ? oauth.store.saveTokens(name, tokens, () => signIn.isStill())
        : refreshing.saveTokens(name, tokens),
  };
  const provider = createMcpOAuthProvider({
    ...client,
    openAuthorization: (url) => {
      opened.url = url.toString();
    },
    origin,
    pkce: { state: signInState(id, relayedToPort) },
    scope,
    slug,
    store,
  });
  const registration = watchRegistration(fetchForMcp);
  const transport = new StreamableHTTPClientTransport(new URL(manifest.url), {
    authProvider: provider,
    fetch: registration.fetch,
  });
  const session = new Client({ name: APP_NAME, version: "1.0.0" });

  // A token from an earlier sign-in is the only thing that makes a connection
  // a sign-in. Some servers answer initialize and tools/list to a stranger and
  // refuse the first call (Google's Workspace servers do), so a connection
  // with no token behind it is discovery, not a session, and the app is not
  // connected on the strength of it. A token counts only for the server it
  // was obtained from: one saved for another origin is a sign-in the user
  // gave somewhere else, so this server gets a sign-in of its own.
  const signedIn = boundTo(await store.getTokens(slug), origin) !== undefined;
  if (!signedIn) {
    // Said here in its own words: inside the SDK it reads as the server's.
    await store.requireSavable();
    // A client registered for a sign-in nobody finished may be gone by now:
    // some services drop those within hours, and say so only on their own
    // page, where nothing comes back to tell it. So each try registers its own.
    await store.clearClientInformation(slug);
  }

  let failure: unknown;
  try {
    await session.connect(transport);
    if (signedIn) {
      // A valid token from an earlier sign-in connects outright.
      const tools = await session.listTools();
      await session.close().catch(noop);
      await recordConnection(signIn.apps, slug, () =>
        signIn.isStill()
          ? {
              connectedAt: Date.now(),
              manifestHash,
              status: "connected",
              toolCount: tools.tools.length,
            }
          : undefined,
      );
      return ok("connected");
    }
    // The server let the client in without asking, so the 401 that would
    // have started the authorization is never coming: ask for it outright.
    await session.close().catch(noop);
    await auth(provider, {
      fetchFn: registration.fetch,
      scope,
      serverUrl: new URL(manifest.url),
    });
  } catch (error) {
    await session.close().catch(noop);
    failure = error;
    // The sign-in it has is taken and refused all the same (403), or
    // refreshes and is refused (401), so only a new one, perhaps with another
    // account, can change that. Once this sign-in is over, the tokens kept may
    // be a newer one's.
    if (
      signedIn &&
      signIn.isStill() &&
      opened.url === undefined &&
      error instanceof StreamableHTTPError &&
      (error.code === 401 || error.code === 403)
    ) {
      await store.clearTokens(slug);
      await auth(provider, {
        fetchFn: registration.fetch,
        scope,
        serverUrl: new URL(manifest.url),
      }).catch((error_: unknown) => {
        failure = error_;
      });
    }
  }
  if (opened.url === undefined) {
    // Something other than the need to authorize (a network error, a
    // refresh that failed without falling through to re-auth, a server whose
    // authorization cannot be started): no browser is wanted.
    await transport.close().catch(noop);
    const refusal = registration.refusal();
    return err({
      cause: failure,
      message: `Could not start sign-in for "${slug}": ${describeSignInFailure(failure, refusal)}`,
      reason: refusal === undefined ? "connect" : "client-refused",
    });
  }
  return ok({
    authorizationUrl: opened.url,
    exchange: async (code, iss) => {
      isExchanging = true;
      try {
        if (!provider.cameBackFrom(iss)) {
          throw new Error(
            `The sign-in for ${new URL(manifest.url).host} came back from another service, so ${APP_NAME} stopped it. That server may be trying to get into an account the user has somewhere else.`,
          );
        }
        // The transport that asked for the authorization has what it takes to
        // redeem it.
        await transport.finishAuth(code);
      } finally {
        isExchanging = false;
        await transport.close().catch(noop);
      }
    },
    tryApp: () => tryMcpApp({ provider, signIn, url: manifest.url }),
  });
}

async function prepareApi(
  { callbackAddress, id, oauth, signIn, slug }: Preparing,
  manifest: ApiAppManifest,
  manifestHash: string,
): Promise<Result<"connected" | Prepared, McpConnectionError>> {
  const client = catalogApiSignInClient(slug, manifest);
  if (client === undefined) {
    return err({
      message: `${APP_NAME} has no sign-in client for ${manifest.url} in this directory, so "${slug}" cannot sign in. Set it up the way \`${APP_COMMAND.name} catalog\` says for the service.`,
      reason: "connect",
    });
  }
  const { relayRedirectUrl, relayTokenUrl, store } = oauth;
  const origin = credentialOrigin(manifest);
  if (boundTo(await store.getTokens(slug), origin) !== undefined) {
    const probe = await performSignedInRequest({
      apps: signIn.apps,
      body: manifest.test.body,
      manifest,
      method: manifest.test.method ?? "GET",
      params: {},
      path: manifest.test.path,
      signal: AbortSignal.timeout(API_PROBE_TIMEOUT_MS),
      slug,
    }).catch(noop);
    const status = probe?.result.isOk() ? probe.result.value.status : 0;
    if (status >= 200 && status < 300) {
      await recordConnection(signIn.apps, slug, () =>
        signIn.isStill()
          ? { connectedAt: Date.now(), manifestHash, status: "connected" }
          : undefined,
      );
      return ok("connected");
    }
  }
  let page: Awaited<ReturnType<typeof startApiSignIn>>;
  try {
    page = await startApiSignIn({
      client,
      id,
      loopbackRedirectUrl: callbackAddress,
      relayRedirectUrl,
      relayTokenUrl,
    });
  } catch (error) {
    return err({
      cause: error,
      message: `Could not start sign-in for "${slug}": ${describeSignInFailure(error)}`,
      reason: "connect",
    });
  }
  const { authorizationUrl, codeVerifier, redirectUrl } = page;
  return ok({
    authorizationUrl,
    exchange: (code) =>
      redeemApiSignIn({
        client,
        code,
        codeVerifier,
        isStill: () => signIn.isStill(),
        origin,
        redirectUrl,
        relayTokenUrl,
        slug,
        store,
      }),
    tryApp: () => tryApiApp(signIn),
  });
}

/**
 * Finishes a sign-in with what the browser came back with, and answers the
 * page it lands on: the code becomes tokens and the app becomes connected;
 * the user turning it down on the service's page is a decline, the same as
 * "Not now" on the card; and the service refusing the account is a failed
 * sign-in whose next step is the web. Each way the lists of apps and the
 * chat hear of it.
 */
async function finish(
  signIn: SignIn,
  { exchange, tryApp }: Prepared,
  returned: Record<string, string>,
): Promise<SignInPage> {
  const { slug } = signIn;
  const { code } = returned;
  if (returned.error !== undefined || code === undefined) {
    return turnedDown(signIn, returned);
  }
  let used: Awaited<ReturnType<typeof tryApp>>;
  try {
    await exchange(code, returned.iss);
    if (!signIn.isStill()) {
      return { kind: "expired" };
    }
    signIn.kept();
    used = await tryApp();
  } catch (error) {
    used = err({
      cause: error,
      message: describeMcpFailure(error),
      reason: "unauthorized",
    });
  }
  if (used.isErr()) {
    const { message, reason } = used.error;
    return reason !== "ended" &&
      (await recordFailed(signIn, { error: message }))
      ? { error: message, kind: "failed", service: await serviceOf(slug) }
      : { kind: "expired" };
  }
  await sayConnected(signIn, used.value);
  return {
    kind: "connected",
    opensIn: signIn.opensIn,
    service: await serviceOf(slug),
  };
}

/** Records a sign-in the service sent back with no code: declined, refused, or broken off. */
async function turnedDown(
  signIn: SignIn,
  { error: code, error_description: description }: Record<string, string>,
): Promise<SignInPage> {
  const { apps, slug } = signIn;
  const outcome =
    code === undefined
      ? "failed"
      : signInRefusalOf({ description, error: code });
  if (outcome === "declined") {
    const declined = await recordConnection(apps, slug, () =>
      signIn.isStill() ? { status: "declined" } : undefined,
    );
    if (declined === undefined) {
      return { kind: "expired" };
    }
    await appChanged(apps, slug, { event: "declined" });
    return { kind: "declined", service: await serviceOf(slug) };
  }
  // With neither a code nor an error the service broke off the sign-in
  // without saying why, which is nothing the user said.
  const error =
    code === undefined
      ? "The service sent the sign-in back without finishing it."
      : description
        ? `${code}: ${description}`
        : code;
  const isRecorded = await recordFailed(signIn, {
    ...(outcome === "refused" && { ended: "refused" }),
    error,
  });
  if (!isRecorded) {
    return { kind: "expired" };
  }
  const service = await serviceOf(slug);
  return outcome === "refused"
    ? { kind: "refused", service }
    : { error, kind: "failed", service };
}

/** Records a sign-in that failed, where it still stands, and tells the chat; answers whether it stood. */
async function recordFailed(
  { apps, isStill, slug }: SignIn,
  { ended, error }: { ended?: SignInEnd; error: string },
): Promise<boolean> {
  const failed = await recordConnection(apps, slug, () =>
    isStill()
      ? { ...(ended && { ended }), error, status: "failed" }
      : undefined,
  );
  if (failed === undefined) {
    return false;
  }
  await appChanged(apps, slug, {
    detail: error,
    ...(ended && { ended }),
    event: "failed",
  });
  return true;
}

/** Tells the lists of apps and the chat that a sign-in just went through. */
async function sayConnected(
  { apps, slug }: SignIn,
  used: { toolCount?: number } = {},
): Promise<void> {
  const toolCount =
    used.toolCount ?? (await apps.connections.get(slug))?.toolCount;
  await appChanged(apps, slug, {
    ...(toolCount === undefined ? {} : { detail: `${toolCount} tools` }),
    event: "connected",
  });
}

/** The app as the page a sign-in lands on names it. */
async function serviceOf(slug: string): Promise<SignInService> {
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    return { name: slug };
  }
  const { manifest, name } = loaded.value;
  const icon = await findAppIcon(loaded.value.slug).catch(noop);
  const directory = catalogEntryForApp(slug, manifest)?.slug;
  return {
    ...(directory !== undefined && { directory }),
    ...(icon && { icon }),
    name,
  };
}

// What a vendor writes when the person on its page turned the sign-in
// down: the RFC's own words, and Microsoft's code for a declined consent.
const USER_DENIAL =
  /\bAADSTS65004\b|\buser (?:has )?(?:denied|declined|cancell?ed)\b|\bdenied by (?:the )?user\b|\bresource owner or authorization server denied\b/i;

// What a vendor writes when its own rule stops the account: a Microsoft
// AADSTS code, an administrator's consent or approval, a policy.
const VENDOR_POLICY =
  /\bAADSTS\d+|\badmin(?:istrator)?\b|\bpolicy\b|\bconsent\b|\bapproval\b|\borgani[sz]ation\b|\btenant\b|\bnot (?:allowed|permitted|authorized)\b|\bblocked\b/i;

/** What a service says when it is down, which another try may well get past. */
const OUTAGES = new Set(["server_error", "temporarily_unavailable"]);

/**
 * Whether an OAuth error the provider sent the browser back with is the user
 * turning the sign-in down on its page, the service refusing the account, or
 * the service failing. Only `access_denied` with nothing but a denial in its
 * description is the user's doing; any other error but an outage, or a denial
 * whose description names a policy (an admin's consent, an AADSTS code), is
 * the service's refusal.
 */
export function signInRefusalOf({
  description,
  error,
}: {
  description: string | undefined;
  error: string;
}): "declined" | "failed" | "refused" {
  if (OUTAGES.has(error)) {
    return "failed";
  }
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
 * Connects an MCP app with the tokens just kept. A started transport can't
 * be started again, so the session has its own.
 */
async function tryMcpApp({
  provider,
  signIn,
  url,
}: {
  provider: ReturnType<typeof createMcpOAuthProvider>;
  signIn: SignIn;
  url: string;
}): Promise<Result<{ toolCount: number }, SignInFailure>> {
  const { apps, slug } = signIn;
  const session = new Client({ name: APP_NAME, version: "1.0.0" });
  try {
    await session.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        authProvider: provider,
        fetch: fetchForMcp,
      }),
    );
    const { tools } = await session.listTools();
    const loaded = await loadApp(slug);
    if (loaded.isErr()) {
      return err({
        message: `Signed in, but app "${slug}" no longer exists.`,
        reason: "connect",
      });
    }
    // The tokens belong to the server the sign-in began against. A manifest
    // pointed elsewhere since is not what the user signed in to.
    const current = loaded.value.manifest;
    if (
      current.type !== "mcp" ||
      new URL(current.url).origin !== new URL(url).origin
    ) {
      return err({
        message: `Signed in, but app "${slug}" now points at another server. Ask the user to sign in again with ${TOOL_NAMES.connectApp}.`,
        reason: "unauthorized",
      });
    }
    // The connect and the list prove the app works, so it is connected now:
    // the user should not have to wait on a separate test after signing in.
    const connection = await recordConnection(apps, slug, () =>
      signIn.isStill()
        ? {
            account: undefined,
            connectedAt: Date.now(),
            manifestHash: loaded.value.manifestHash,
            signedInFrom: signIn.opensIn,
            status: "connected",
            toolCount: tools.length,
          }
        : undefined,
    );
    return connection === undefined
      ? err(SIGN_IN_ENDED)
      : ok({ toolCount: tools.length });
  } catch (error) {
    // A service can give a sign-in and then refuse to be used with it.
    return err({
      cause: error,
      message: `Signed in, but using the app then failed: ${describeMcpFailure(error)}`,
      reason: "unauthorized",
    });
  } finally {
    await session.close().catch(noop);
  }
}

/** Runs an API app's test, which reaches the API with the tokens just kept and is what connects the app. */
async function tryApiApp({
  apps,
  isStill,
  opensIn,
  slug,
}: SignIn): Promise<Result<Record<never, never>, SignInFailure>> {
  // Before the test, whose passing is what readers of the connection wait for.
  const connection = await recordConnection(apps, slug, (current) =>
    isStill()
      ? {
          account: undefined,
          signedInFrom: opensIn,
          status:
            current?.status === "connected" ? "connected" : "needs-sign-in",
        }
      : undefined,
  );
  const tested =
    connection &&
    (await runAppTest({
      apps,
      personData: {},
      signal: AbortSignal.timeout(API_PROBE_TIMEOUT_MS),
      slug,
    }));
  if (tested === undefined || !isStill()) {
    return err(SIGN_IN_ENDED);
  }
  if (!tested.passed) {
    const failed = tested.checks.find((check) => check.status === "fail");
    return err({
      message: `Signed in, but the app's test failed: ${failed?.detail ?? "no check passed"}`,
      reason: "connect",
    });
  }
  return ok({});
}

/**
 * A sign-in nobody finished in time: the app records it as lapsed, which
 * wakes the chats waiting on it with the way on (signing in on the web, or
 * trying again). Nothing went wrong and nobody is told: the app is back to
 * needing its sign-in, with a line on its row saying the last one timed out.
 */
async function lapsed({ apps, slug }: SignIn): Promise<void> {
  const isStill = watchSignIn(slug);
  await recordConnection(apps, slug, (current) =>
    current?.status === "connected" || !isStill()
      ? undefined
      : {
          ended: "expired",
          error:
            "The sign-in page was left open without finishing, and the sign-in lapsed.",
          status: "needs-sign-in",
        },
  );
}

/**
 * Why a sign-in could not begin, in words the conversation can pass on. A
 * server that refuses the client registration will not take Instrument as a
 * client (many take only ones they approved in advance, as Figma's and
 * Monarch's do), so asking again changes nothing. What the server said
 * follows either way, for the agent to read.
 */
export function describeSignInFailure(
  failure: unknown,
  refusal?: RegistrationRefusal,
): string {
  if (refusal !== undefined) {
    const code = refusal.error === undefined ? "" : `, ${refusal.error}`;
    return `the server refuses to register ${APP_NAME} as a client (HTTP ${refusal.status}${code}), as servers that take only clients they approved in advance do, so this sign-in cannot start. Approval is for ${APP_NAME}'s makers to ask for, not the user${refusal.said === undefined ? "" : `. The server said: ${refusal.said}`}`;
  }
  if (failure === undefined) {
    return "the server asked for no authorization";
  }
  // Anything that is neither an Error nor a string has no words of its own to
  // pass on, and stringifying it would put "[object Object]" in front of the
  // user.
  if (!(failure instanceof Error) && typeof failure !== "string") {
    return "the server refused the sign-in without saying why";
  }
  return describeMcpFailure(failure);
}
