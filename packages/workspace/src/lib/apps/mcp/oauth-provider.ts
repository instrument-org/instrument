import { APP_DOMAIN, APP_NAME } from "@instrument-org/shared";
import {
  discoverOAuthServerInfo,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
  type OAuthClientInformation,
  type OAuthClientInformationFull,
  type OAuthClientMetadata,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

import { catalogRelayedSignIn } from "../catalog";
import { boundTo, type OriginBound } from "../origin-bound";
import { fetchForMcp } from "./fetch";

/**
 * Instrument's client metadata document, whose address is its client id with
 * a vendor that reads one in place of a registration. The website serves it;
 * it names the loopback callback and not our API's relay. A connection keeps
 * the client id saved with it, so one made with the earlier domain's document
 * refreshes with that id, which the earlier domain keeps serving.
 */
const CLIENT_METADATA_URL = `https://${APP_DOMAIN}/oauth/client-metadata.json`;

/**
 * Why the SDK went on to a new authorization:
 * - `no-sign-in`: no token is stored for this server.
 * - `refresh-refused`: the token endpoint refused the refresh (`invalid_grant`)
 *   or the client, and the SDK cleared what it refused.
 * - `refresh-unanswered`: a refresh was tried and failed some other way (a
 *   server error, a network failure, an answer it could not read). The SDK
 *   goes on to authorize without saying so, but the refresh token stands.
 * - `no-refresh-token`: the access token was refused and there is none to
 *   refresh it with.
 */
export type AuthorizationWhy =
  | "no-refresh-token"
  | "no-sign-in"
  | "refresh-refused"
  | "refresh-unanswered";

/**
 * Everything the OAuth flow must persist for one app, keyed by slug. The
 * desktop app backs this with a sealed key file (`storedSignIns`) so secrets
 * never touch the apps store or the model. Each write settles once it is on
 * disk, and fails where it isn't.
 *
 * - client info: the result of dynamic client registration (RFC 7591).
 * - tokens: access/refresh tokens; the SDK reads them on connect and refreshes.
 *
 * Client info and tokens are kept with the origin of the MCP server they were
 * obtained for, and handed back only to a provider for that same origin.
 *
 * `isStill`, where given, is asked in the step that writes, and nothing is
 * written once it says no: a sign-in that ended while it was being finished
 * leaves the app's as they are.
 */
export interface McpOAuthStore {
  clearClientInformation(slug: string, isStill?: () => boolean): Promise<void>;
  /** Clears the tokens, or with `refused`, only where those are still the ones kept. */
  clearTokens(slug: string, refused?: OAuthTokens): Promise<void>;
  getClientInformation(
    slug: string,
  ): Promise<OriginBound<OAuthClientInformationFull> | undefined>;
  getTokens(slug: string): Promise<OriginBound<OAuthTokens> | undefined>;
  /** Fails where a change made now couldn't be saved, as with no keyring to seal with. */
  requireSavable(): Promise<void>;
  saveClientInformation(
    slug: string,
    info: OriginBound<OAuthClientInformationFull>,
    isStill?: () => boolean,
  ): Promise<void>;
  /**
   * Keeps the tokens a refresh got for `spent`, only where those are still
   * the ones kept: a disconnect, or a new sign-in, while the refresh was out
   * stands. Answers whether they were kept.
   */
  saveRefreshedTokens(
    slug: string,
    tokens: OriginBound<OAuthTokens>,
    spent: OAuthTokens,
  ): Promise<boolean>;
  saveTokens(
    slug: string,
    tokens: OriginBound<OAuthTokens>,
    isStill?: () => boolean,
  ): Promise<void>;
}

/**
 * `store` as a provider that only refreshes has it: the tokens it saves are
 * kept only over the ones it last read, so a disconnect, or a new sign-in,
 * while the refresh was out stands.
 */
export function storeForRefresh(store: McpOAuthStore): McpOAuthStore {
  let read: OAuthTokens | undefined;
  return {
    ...store,
    getTokens: async (slug) => {
      const stored = await store.getTokens(slug);
      read = stored?.value;
      return stored;
    },
    saveTokens: async (slug, tokens) => {
      if (read !== undefined) {
        await store.saveRefreshedTokens(slug, tokens, read);
        read = tokens.value;
      }
    },
  };
}

/**
 * Build an OAuthClientProvider (the SDK contract) for one MCP app. The
 * SDK drives discovery, dynamic client registration, the PKCE authorization
 * URL, and token exchange/refresh; this provider supplies storage, the
 * loopback redirect URL, and the browser-open action.
 *
 * `openAuthorization` is injected by the host (Electron opens the system
 * browser); in a non-interactive context it can throw or no-op.
 *
 * `clientId` is a client Instrument registered with the vendor, for a server
 * that takes no dynamic registration: the SDK uses it as it stands and never
 * registers one. `pkce` has the state the authorization page's address
 * carries and, from then on, the verifier its code is redeemed with: they
 * live with the sign-in that made them, in memory alone, and a provider
 * that finishes none has its own. `authorizationParams` are added to the authorization page's address, and
 * so is `scope` for such a client.
 *
 * `tokenExchange` names a token endpoint that stands in for the one the
 * server's authorization server advertises, for a client whose secret our API
 * holds: the code is redeemed and the token refreshed there. The SDK takes
 * its endpoints from the discovery state, so the provider runs the discovery
 * itself and hands back the result with the token endpoint replaced.
 *
 * A server that registers no clients on the spot and reads a client metadata
 * document is given Instrument's. The SDK would take the document over a
 * registration wherever both are offered, so it is withheld from a server
 * that registers.
 *
 * `origin` is the MCP server's origin under the manifest as it stands. What
 * this provider saves is recorded against it, and what it reads back is only
 * what was saved for it: a manifest pointed at another server gets no token
 * and no client registration, so the SDK asks for a fresh sign-in there
 * instead of handing that server the user's session.
 */
export function createMcpOAuthProvider({
  authorizationParams,
  clientId,
  openAuthorization,
  origin,
  pkce = { state: crypto.randomUUID() },
  redirectUrl,
  scope,
  slug,
  store,
  tokenExchange,
}: {
  authorizationParams?: Record<string, string>;
  clientId?: string;
  openAuthorization: (url: URL, why: AuthorizationWhy) => Promise<void> | void;
  origin: string;
  pkce?: { codeVerifier?: string; state: string };
  redirectUrl: string;
  scope?: string;
  slug: string;
  store: McpOAuthStore;
  tokenExchange?: { serverUrl: string; tokenUrl: string };
}): OAuthClientProvider {
  // The SDK's type has no `application_type`, which the MCP spec has every
  // client say: without it an OpenID server takes the client for a web app,
  // which may not call back to the loopback.
  const clientMetadata: OAuthClientMetadata & { application_type: "native" } = {
    application_type: "native",
    client_name: APP_NAME,
    grant_types: ["authorization_code", "refresh_token"],
    redirect_uris: [redirectUrl],
    response_types: ["code"],
    scope,
    token_endpoint_auth_method: "none",
  };

  let registers = true;
  let discovered: Promise<OAuthDiscoveryState> | undefined;
  const discoveryState =
    tokenExchange === undefined
      ? undefined
      : () =>
          (discovered ??= discoverWithTokenUrl(tokenExchange).catch(
            (error: unknown) => {
              // A failed discovery is tried again on the next call.
              discovered = undefined;
              throw error;
            },
          ));
  // The tokens this provider last read or saved: the only ones it may
  // invalidate, since newer ones in the store came from another caller.
  let known: OAuthTokens | undefined;
  // Whether the SDK cleared tokens this provider handed it, for a refusal.
  let refused = false;

  return {
    clientInformation: async () =>
      clientId === undefined
        ? boundTo(await store.getClientInformation(slug), origin)
        : { client_id: clientId },
    clientMetadata,
    get clientMetadataUrl() {
      const onLoopback = new URL(redirectUrl).hostname === "127.0.0.1";
      return registers || !onLoopback ? undefined : CLIENT_METADATA_URL;
    },
    discoveryState,
    codeVerifier: () => {
      if (pkce.codeVerifier === undefined) {
        throw new Error(
          `The sign-in to "${slug}" has no PKCE code verifier; start it again.`,
        );
      }
      return pkce.codeVerifier;
    },
    // The SDK calls this when a grant fails (e.g. a refresh token was revoked),
    // then retries -- so clearing the bad tokens lets the retry fall through to
    // a fresh browser authorization instead of looping on the dead token.
    // Tokens another caller saved since this one read its own are left for
    // the retry to use: they are what a concurrent refresh just obtained.
    invalidateCredentials: async (invalidateScope) => {
      if (invalidateScope === "all" || invalidateScope === "client") {
        await store.clearClientInformation(slug);
      }
      if (invalidateScope === "all" || invalidateScope === "tokens") {
        if (known !== undefined) {
          await store.clearTokens(slug, known);
        }
        known = undefined;
        refused = true;
      }
      if (invalidateScope === "all" || invalidateScope === "verifier") {
        delete pkce.codeVerifier;
      }
      if (invalidateScope === "all" || invalidateScope === "discovery") {
        discovered = undefined;
      }
    },
    redirectToAuthorization: (authorizationUrl) => {
      // The SDK prefers the scopes a challenge or the server's metadata names
      // over the client's own. A registered client asks for what it was
      // registered for, since a server can list scopes the vendor has not
      // granted the client.
      if (clientId !== undefined && scope !== undefined) {
        authorizationUrl.searchParams.set("scope", scope);
      }
      for (const [name, value] of Object.entries(authorizationParams ?? {})) {
        authorizationUrl.searchParams.set(name, value);
      }
      // The SDK reaches here with a refresh token in hand only after that
      // refresh failed in a way it does not treat as a refusal.
      const why: AuthorizationWhy =
        known?.refresh_token !== undefined
          ? "refresh-unanswered"
          : refused
            ? "refresh-refused"
            : known === undefined
              ? "no-sign-in"
              : "no-refresh-token";
      return openAuthorization(authorizationUrl, why);
    },
    redirectUrl,
    saveClientInformation: (info: OAuthClientInformation) =>
      // DCR always returns the full shape; persist it for later reads.
      store.saveClientInformation(slug, {
        origin,
        value: info as OAuthClientInformationFull,
      }),
    saveCodeVerifier: (verifier) => {
      pkce.codeVerifier = verifier;
    },
    // The SDK reads `clientMetadataUrl` only after this.
    saveDiscoveryState: ({ authorizationServerMetadata }) => {
      registers =
        authorizationServerMetadata === undefined ||
        authorizationServerMetadata.registration_endpoint !== undefined;
    },
    saveTokens: (tokens) => {
      known = tokens;
      return store.saveTokens(slug, { origin, value: tokens });
    },
    state: () => pkce.state,
    tokens: async () => {
      known = boundTo(await store.getTokens(slug), origin);
      return known;
    },
  };
}

/**
 * The server's discovery, as the SDK would run it, with the authorization
 * server's token endpoint replaced by `tokenUrl`. A server whose
 * authorization server publishes no metadata has no token endpoint to
 * replace, so the sign-in stops there rather than going to a guessed one
 * without the secret.
 */
async function discoverWithTokenUrl({
  serverUrl,
  tokenUrl,
}: {
  serverUrl: string;
  tokenUrl: string;
}): Promise<OAuthDiscoveryState> {
  const info = await discoverOAuthServerInfo(serverUrl, {
    fetchFn: fetchForMcp,
  });
  if (info.authorizationServerMetadata === undefined) {
    throw new Error(
      `The sign-in server for ${serverUrl} publishes no metadata, so its token endpoint cannot be replaced.`,
    );
  }
  return {
    ...info,
    authorizationServerMetadata: {
      ...info.authorizationServerMetadata,
      token_endpoint: tokenUrl,
    },
  };
}

/**
 * Which client a sign-in to an MCP server uses and where the vendor sends the
 * browser back. A server Instrument holds a registered client for signs in
 * with it through our API's relay, the state naming the loopback port the
 * relay passes the browser on to (`relayedToPort`), with the scopes and authorization page
 * parameters the directory gives, and redeems its code at our API when the
 * directory says the API holds the client's secret. A server whose vendor
 * approves callbacks registers a client with the relay's address; any other
 * registers one that comes straight back to the loopback.
 */
export function mcpSignInClient({
  loopbackRedirectUrl,
  relayRedirectUrl,
  relayTokenUrl,
  serverUrl,
}: {
  loopbackRedirectUrl: string;
  relayRedirectUrl: (service: string) => string;
  relayTokenUrl: (service: string) => string;
  serverUrl: string;
}): Pick<
  Parameters<typeof createMcpOAuthProvider>[0],
  "authorizationParams" | "clientId" | "redirectUrl" | "scope" | "tokenExchange"
> & { relayedToPort?: string } {
  const relayed = catalogRelayedSignIn(serverUrl);
  if (relayed === undefined) {
    return { redirectUrl: loopbackRedirectUrl };
  }
  return {
    ...(relayed.authorizationParams && {
      authorizationParams: relayed.authorizationParams,
    }),
    ...(relayed.clientId !== undefined && { clientId: relayed.clientId }),
    redirectUrl: relayRedirectUrl(relayed.service),
    ...(relayed.scope && { scope: relayed.scope }),
    relayedToPort: new URL(loopbackRedirectUrl).port,
    ...(relayed.tokenExchange === "api" && {
      tokenExchange: {
        serverUrl,
        tokenUrl: relayTokenUrl(relayed.service),
      },
    }),
  };
}
