import { TOOL_NAMES } from "../../../tools/name";
import { type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { type OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

import { getWorkspaceConfig } from "../../workspace-config";
import { type McpAppManifest } from "../manifest";
import { credentialOrigin } from "../origin-bound";
import { webInsteadUrl } from "../site";
import { signInAgain } from "../../../model-text/commands/app-ways-model-text";
import {
  createMcpOAuthProvider,
  mcpSignInClient,
  type McpOAuthStore,
} from "./oauth-provider";
import { SignInAgainError } from "./sign-in-again-error";

/**
 * What a command meets when the stored sign-in's refresh failed without the
 * service refusing it (a server error, a network failure): the sign-in may
 * still hold, so nothing is written down and the call can be tried again.
 */
class RefreshFailedError extends Error {}

/**
 * The OAuth provider an `app` command uses to reach an OAuth MCP app. It reads
 * (and lets the SDK refresh) tokens the interactive sign-in obtained; it
 * cannot start a sign-in, since a command cannot open a browser and wait, so
 * `redirectToAuthorization` throws, which surfaces as an unauthorized error
 * that tells the agent to ask the user to sign in again.
 *
 * It never finishes an authorization either, so the PKCE state and verifier
 * the SDK writes on the way to that throw stay with this provider rather than
 * in the store's slot for the app, where a sign-in the user has open keeps
 * the verifier its callback needs. The tokens it saves are a refresh's, kept
 * only over the ones the refresh spent.
 *
 * Undefined for non-OAuth apps and when no OAuth store is configured
 * (headless and test contexts); callers treat the latter as "sign-in is not
 * available here".
 */
export function mcpAuthProviderForCommand(
  slug: string,
  manifest: McpAppManifest,
): OAuthClientProvider | undefined {
  if (manifest.auth.kind !== "oauth") {
    return undefined;
  }
  const oauth = getWorkspaceConfig().apps.oauth;
  if (!oauth) {
    return undefined;
  }
  const signIn = mcpSignInClient({
    loopbackRedirectUrl: oauth.redirectUrl(),
    relayRedirectUrl: oauth.relayRedirectUrl,
    relayTokenUrl: oauth.relayTokenUrl,
    serverUrl: manifest.url,
  });
  return createMcpOAuthProvider({
    ...signIn,
    openAuthorization: (_url, why) => {
      if (why === "refresh-unanswered") {
        throw new RefreshFailedError(
          `The sign-in could not be refreshed just now, and the service did not refuse it. Try again in a moment; if it keeps failing, ask the user to sign in again with ${TOOL_NAMES.connectApp}.`,
        );
      }
      throw new SignInAgainError(
        signInAgain(slug, webInsteadUrl(slug, manifest)),
        why,
      );
    },
    origin: credentialOrigin(manifest),
    scope: manifest.auth.scope ?? signIn.scope,
    slug,
    store: forCommand(oauth.store),
  });
}

/**
 * The store as one command's provider has it: PKCE material in memory for
 * it alone, and tokens saved only over the ones it last read.
 */
function forCommand(store: McpOAuthStore): McpOAuthStore {
  const own: { state?: string; tokens?: OAuthTokens; verifier?: string } = {};
  return {
    ...store,
    clearTransient: () => {
      delete own.state;
      delete own.verifier;
      return Promise.resolve();
    },
    getCodeVerifier: () => Promise.resolve(own.verifier),
    getState: () => Promise.resolve(own.state),
    getTokens: async (slug) => {
      const stored = await store.getTokens(slug);
      own.tokens = stored?.value;
      return stored;
    },
    saveCodeVerifier: (_slug, verifier) => {
      own.verifier = verifier;
      return Promise.resolve();
    },
    saveState: (_slug, state) => {
      own.state = state;
      return Promise.resolve();
    },
    saveTokens: async (slug, tokens) => {
      if (own.tokens !== undefined) {
        await store.saveRefreshedTokens(slug, tokens, own.tokens);
        own.tokens = tokens.value;
      }
    },
  };
}
