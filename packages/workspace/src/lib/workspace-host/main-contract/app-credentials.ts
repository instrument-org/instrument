import { type WorkspaceInput } from "../../workspace";
import {
  appsWithConnection,
  storedConnections,
} from "../../apps/stored-connections";
import {
  appsWithKeys,
  forgetAppKeys,
  readAppKeys,
  saveAppKeys,
} from "../../apps/stored-keys";
import {
  appsWithSignIn,
  forgetAppSignIn,
  storedSignIns,
} from "../../apps/stored-sign-ins";
import { type FromMain } from "./from-main";

/**
 * What the host keeps about the apps: their keys and sign-ins, in key files
 * main seals, and their connections, in a file of its own beside them. A
 * sign-in with OAuth has its pages shown by main and goes through our API's
 * relay (`HostStart.signInRelay`); where main has none, `oauth` is left out.
 */
export function appCredentialsFromMain(
  main: FromMain,
): Pick<WorkspaceInput, "apps"> {
  const { signInRelay } = main.start;
  return {
    apps: {
      connections: storedConnections,
      // The connection goes last: an app whose keys or tokens couldn't be
      // taken away is still connected.
      forget: async (slug) => {
        await forgetAppKeys(slug);
        await forgetAppSignIn(slug);
        await storedConnections.remove(slug);
      },
      getCredentials: readAppKeys,
      ...(signInRelay !== undefined && {
        oauth: {
          pages: main.client.signInPages,
          relayRedirectUrl: (service: string) =>
            `${signInRelay}/oauth/${service}/callback`,
          relayTokenUrl: (service: string) =>
            `${signInRelay}/oauth/${service}/token`,
          store: storedSignIns,
        },
      }),
      saveCredentials: saveAppKeys,
      storedFor: async () => [
        ...new Set([
          ...(await appsWithKeys()),
          ...(await appsWithSignIn()),
          ...(await appsWithConnection()),
        ]),
      ],
    },
  };
}
