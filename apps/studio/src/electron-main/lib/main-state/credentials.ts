import { onAuthServerPort } from "@/electron-main/auth/state";
import { appCredentialsInput } from "@/electron-main/lib/workspace-input/app-credentials";
import { credentialsStateOf } from "@instrument-org/workspace/electron";
import {
  type CredentialsState,
  type MainStateSource,
} from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

/** The apps' sign-in addresses as main's own config builds them now. */
function credentialsNow(): CredentialsState["credentials"] {
  return credentialsStateOf(appCredentialsInput()).credentials;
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
