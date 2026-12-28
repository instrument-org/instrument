import { type WorkspaceAppsConfig } from "../../../types";
import { TOOL_NAMES } from "../../../tools/name";
import { type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";

import { type McpAppManifest } from "../manifest";
import { credentialOrigin } from "../origin-bound";
import { webInsteadUrl } from "../site";
import { signInAgain } from "../../../model-text/commands/app-ways-model-text";
import {
  createMcpOAuthProvider,
  mcpSignInClient,
  type McpOAuthStore,
  storeForRefresh,
} from "./oauth-provider";
import { SignInAgainError } from "./sign-in-again-error";

/**
 * What a command meets when the stored sign-in's refresh failed without the
 * service refusing it (a server error, a network failure): the sign-in may
 * still hold, so nothing is written down and the call can be tried again.
 */
class RefreshFailedError extends Error {}

/** The loopback address a command's provider gives, which no browser is ever sent to. */
const NOWHERE = "http://127.0.0.1/";

/**
 * The OAuth provider an `app` command uses to reach an OAuth MCP app. It reads
 * (and lets the SDK refresh) tokens the interactive sign-in obtained; it
 * cannot start a sign-in, since a command cannot open a browser and wait, so
 * `redirectToAuthorization` throws, which surfaces as an unauthorized error
 * that tells the agent to ask the user to sign in again.
 *
 * It never finishes an authorization either, so nowhere has to be listening
 * at the address it gives (`NOWHERE`). The tokens it saves are a refresh's,
 * kept only over the ones the refresh spent.
 *
 * Undefined for non-OAuth apps and when no OAuth store is configured
 * (headless and test contexts); callers treat the latter as "sign-in is not
 * available here".
 */
export function mcpAuthProviderForCommand(
  apps: Pick<WorkspaceAppsConfig, "oauth">,
  slug: string,
  manifest: McpAppManifest,
): OAuthClientProvider | undefined {
  if (manifest.auth.kind !== "oauth") {
    return undefined;
  }
  const oauth = apps.oauth;
  if (!oauth) {
    return undefined;
  }
  const { relayedToPort: _port, ...signIn } = mcpSignInClient({
    loopbackRedirectUrl: NOWHERE,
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
 * The store as one command's provider has it: tokens saved only over the
 * ones it last read (`storeForRefresh`), and a client the SDK registers on
 * its way to `openAuthorization` dropped, since no sign-in finishes with it.
 */
function forCommand(store: McpOAuthStore): McpOAuthStore {
  return {
    ...storeForRefresh(store),
    saveClientInformation: () => Promise.resolve(),
  };
}
