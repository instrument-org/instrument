import { onAuthServerPort } from "@/electron-main/auth/state";
import {
  appOAuthRedirectUrl,
  appOAuthRelayUrl,
  appOAuthTokenUrl,
} from "@/electron-main/lib/apps";
import { credentialsStateOf } from "@instrument-org/workspace/electron";
import {
  type CredentialsState,
  type MainStateSource,
} from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

/** The apps' sign-in addresses as main builds them now. */
function credentialsNow(): CredentialsState["credentials"] {
  return credentialsStateOf({
    apps: {
      oauth: {
        redirectUrl: appOAuthRedirectUrl,
        relayRedirectUrl: appOAuthRelayUrl,
        relayTokenUrl: appOAuthTokenUrl,
      },
    },
  }).credentials;
}

/**
 * Main's state of the apps' sign-in addresses, as the host reads it: read
 * again when the callback server binds a port, which a sign-in comes back
 * to, and pushed when it reads otherwise than it last did. The relay's
 * addresses are settled at launch (`settlePlatformApiServer`).
 */
export const credentialsState: MainStateSource<CredentialsState> = {
  changes: (push) => {
    let sent = credentialsNow();
    return onAuthServerPort(() => {
      const credentials = credentialsNow();
      if (!isEqual(credentials, sent)) {
        sent = credentials;
        push({ credentials });
      }
    });
  },
  full: () => ({ credentials: credentialsNow() }),
};
