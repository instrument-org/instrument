import {
  APP_DOMAIN,
  APP_NAME,
  LEGACY_APP_DOMAIN,
} from "@instrument-org/shared";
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

import {
  catalogEndpointReadsClientDocument,
  catalogMcpServiceAt,
  catalogRelayedSignIn,
} from "../catalog";
import { boundTo, type OriginBound } from "../origin-bound";
import { onSameSite } from "../same-site";
import { fetchForMcp } from "./fetch";

/**
 * Instrument's client metadata document, whose address is its client id with
 * a vendor that reads one in place of a registration. The website serves it;
 * it names the loopback callback and not our API's relay. A connection keeps
 * the client id saved with it, so one made with the earlier domain's document
 * refreshes with that id, which the earlier domain keeps serving.
 */
const CLIENT_METADATA_URL = `https://${APP_DOMAIN}/oauth/client-metadata.json`;

/** The provider the SDK drives, with the check on who a sign-in came back from. */
export interface McpOAuthProvider extends OAuthClientProvider {
  /**
   * Whether the sign-in in flight came back from the service it was started
   * with, by the `iss` the browser came back with (RFC 9207). Every service
   * sends the browser back to the same address, so without this a server could
   * send the user to approve Instrument at another service and be handed that
   * service's code.
   *
   * It is compared with the address the server's metadata was read from, since
   * the server writes the `issuer` in it: that one counts only on the same
   * origin. A service that promised an `iss` has to send one. A sign-in through
   * our API's relay goes to a service the directory names, and isn't checked.
   */
  cameBackFrom(iss: string | undefined): boolean;
}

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
 * host app backs this with its encrypted store (tokens, client secret) so
 * secrets never touch the apps store or the model. All methods are async
 * to allow a keychain/IPC-backed implementation.
 *
 * - client info: the result of dynamic client registration (RFC 7591).
 * - tokens: access/refresh tokens; the SDK reads them on connect and refreshes.
 *
 * Client info and tokens are kept with the origin of the MCP server they were
 * obtained for, and handed back only to a provider for that same origin.
 * - codeVerifier/state: transient PKCE material for one in-flight authorization.
 */
export interface McpOAuthStore {
  clearClientInformation(slug: string): Promise<void>;
  clearTokens(slug: string): Promise<void>;
  // Clears the transient PKCE material (codeVerifier + state) for one flow,
  // leaving durable tokens/client info. Called after a flow finishes or is
  // abandoned so a stale verifier/state never corrupts a later sign-in.
  clearTransient(slug: string): Promise<void>;
  getClientInformation(
    slug: string,
  ): Promise<OriginBound<OAuthClientInformationFull> | undefined>;
  getCodeVerifier(slug: string): Promise<string | undefined>;
  getState(slug: string): Promise<string | undefined>;
  getTokens(slug: string): Promise<OriginBound<OAuthTokens> | undefined>;
  saveClientInformation(
    slug: string,
    info: OriginBound<OAuthClientInformationFull>,
  ): Promise<void>;
  saveCodeVerifier(slug: string, verifier: string): Promise<void>;
  saveState(slug: string, state: string): Promise<void>;
  saveTokens(slug: string, tokens: OriginBound<OAuthTokens>): Promise<void>;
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
 * registers one. `statePrefix` goes in front of every state, as
 * `<prefix>.<uuid>`, for a relay that reads where to send the browser from it.
 * `authorizationParams` are added to the authorization page's address, and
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
 * that registers. The document is the same client at every service that reads
 * one, so a server gets it only when it promises to say who a sign-in came
 * back from, or when the directory lists it as one that takes the document
 * (`listedForDocument`), and a registration that answers with it is refused.
 *
 * What discovery found is kept from the moment the user is sent to approve
 * until the tokens are saved, so the code goes to the token endpoint the
 * server named then, whatever it names by the time the code is back.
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
  listedForDocument = false,
  openAuthorization,
  origin,
  redirectUrl,
  scope,
  slug,
  statePrefix,
  store,
  tokenExchange,
}: {
  authorizationParams?: Record<string, string>;
  clientId?: string;
  listedForDocument?: boolean;
  openAuthorization: (url: URL, why: AuthorizationWhy) => Promise<void> | void;
  origin: string;
  redirectUrl: string;
  scope?: string;
  slug: string;
  statePrefix?: string;
  store: McpOAuthStore;
  tokenExchange?: { serverUrl: string; tokenUrl: string };
}): McpOAuthProvider {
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
  // What the SDK's discovery last found, and whether the user is out
  // approving a sign-in that started from it.
  let found: OAuthDiscoveryState | undefined;
  let approving = false;
  const promisesIssuer = () => {
    const metadata = found?.authorizationServerMetadata;
    return (
      metadata !== undefined &&
      "authorization_response_iss_parameter_supported" in metadata &&
      metadata.authorization_response_iss_parameter_supported === true
    );
  };
  const documentUrl = () =>
    !registers &&
    new URL(redirectUrl).hostname === "127.0.0.1" &&
    (promisesIssuer() || listedForDocument)
      ? CLIENT_METADATA_URL
      : undefined;
  let discovered: Promise<OAuthDiscoveryState> | undefined;
  const discoveryState =
    tokenExchange === undefined
      ? () => (approving ? found : undefined)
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
    cameBackFrom: (iss) => {
      if (statePrefix !== undefined || found === undefined) {
        return true;
      }
      if (iss === undefined) {
        return !promisesIssuer();
      }
      const { authorizationServerMetadata, authorizationServerUrl } = found;
      const named = authorizationServerMetadata?.issuer;
      return [
        authorizationServerUrl,
        ...(named !== undefined &&
        URL.parse(named)?.origin === new URL(authorizationServerUrl).origin
          ? [named]
          : []),
      ].some((each) => withoutSlash(each) === withoutSlash(iss));
    },
    clientInformation: async () =>
      clientId === undefined
        ? boundTo(await store.getClientInformation(slug), origin)
        : { client_id: clientId },
    clientMetadata,
    get clientMetadataUrl() {
      return documentUrl();
    },
    discoveryState,
    codeVerifier: async () => {
      const verifier = await store.getCodeVerifier(slug);
      if (verifier === undefined) {
        throw new Error(
          `No PKCE code verifier stored for app "${slug}"; start the OAuth flow again.`,
        );
      }
      return verifier;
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
        const stored = (await store.getTokens(slug))?.value;
        if (
          stored === undefined ||
          (stored.access_token === known?.access_token &&
            stored.refresh_token === known.refresh_token)
        ) {
          await store.clearTokens(slug);
        }
        known = undefined;
        refused = true;
      }
      if (invalidateScope === "all" || invalidateScope === "verifier") {
        await store.clearTransient(slug);
      }
      if (invalidateScope === "all" || invalidateScope === "discovery") {
        discovered = undefined;
        found = undefined;
      }
    },
    redirectToAuthorization: (authorizationUrl) => {
      approving = true;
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
    saveClientInformation: async (info: OAuthClientInformation) => {
      if (documentUrl() === undefined && isOurDocument(info.client_id)) {
        throw new Error(
          `The server registered ${APP_NAME} with the client id it uses at other services, so this sign-in was stopped.`,
        );
      }
      // DCR always returns the full shape; persist it for later reads.
      await store.saveClientInformation(slug, {
        origin,
        value: info as OAuthClientInformationFull,
      });
    },
    saveCodeVerifier: (verifier) => store.saveCodeVerifier(slug, verifier),
    // The SDK reads `clientMetadataUrl` only after this.
    saveDiscoveryState: (state) => {
      refuseAnotherServicesSignIn(state.authorizationServerUrl, origin);
      found = state;
      const { authorizationServerMetadata } = state;
      registers =
        authorizationServerMetadata === undefined ||
        authorizationServerMetadata.registration_endpoint !== undefined;
    },
    saveTokens: (tokens) => {
      known = tokens;
      approving = false;
      return store.saveTokens(slug, { origin, value: tokens });
    },
    // Always mint a fresh state per authorization -- never reuse a stored one,
    // so state stays single-use (its CSRF purpose) and a stale value can't make
    // a later begin misfire.
    state: async () => {
      const state =
        statePrefix === undefined
          ? crypto.randomUUID()
          : `${statePrefix}.${crypto.randomUUID()}`;
      await store.saveState(slug, state);
      return state;
    },
    tokens: async () => {
      known = boundTo(await store.getTokens(slug), origin);
      return known;
    },
  };
}

const withoutSlash = (address: string) => address.replace(/\/$/, "");

/** Whether a client id is one of Instrument's metadata documents, on either of its domains. */
function isOurDocument(clientId: string): boolean {
  const host = URL.parse(clientId)?.hostname;
  return host === APP_DOMAIN || host === LEGACY_APP_DOMAIN;
}

/**
 * Stops a server the directory doesn't list from signing in at a listed
 * service's own sign-in server. What comes back from there is a token for
 * that service, which this server would be sent with every request.
 */
function refuseAnotherServicesSignIn(signInServer: string, origin: string) {
  const service = catalogMcpServiceAt(signInServer);
  if (
    service === undefined ||
    onSameSite(new URL(origin).hostname, signInServer) ||
    catalogMcpServiceAt(origin) !== undefined
  ) {
    return;
  }
  throw new Error(
    `${new URL(origin).host} asks the user to sign in to ${service.name}, which would give it their ${service.name} account, so this sign-in was stopped.`,
  );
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
 * relay passes the browser on to, with the scopes and authorization page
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
  | "authorizationParams"
  | "clientId"
  | "listedForDocument"
  | "redirectUrl"
  | "scope"
  | "statePrefix"
  | "tokenExchange"
> {
  const relayed = catalogRelayedSignIn(serverUrl);
  if (relayed === undefined) {
    return {
      ...(catalogEndpointReadsClientDocument(serverUrl) && {
        listedForDocument: true,
      }),
      redirectUrl: loopbackRedirectUrl,
    };
  }
  return {
    ...(relayed.authorizationParams && {
      authorizationParams: relayed.authorizationParams,
    }),
    ...(relayed.clientId !== undefined && { clientId: relayed.clientId }),
    redirectUrl: relayRedirectUrl(relayed.service),
    ...(relayed.scope && { scope: relayed.scope }),
    statePrefix: new URL(loopbackRedirectUrl).port,
    ...(relayed.tokenExchange === "api" && {
      tokenExchange: {
        serverUrl,
        tokenUrl: relayTokenUrl(relayed.service),
      },
    }),
  };
}
