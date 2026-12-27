import { type WorkspaceInput } from "../../workspace";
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
import { credentialsReads } from "../main-state/credentials";
import { type FromMain } from "./from-main";

/**
 * What the host keeps about the apps: their keys and sign-ins, in key files
 * main seals, their connections through main's service, and the sign-in
 * addresses from the host's copy of main's state. Where main has no
 * addresses for a sign-in with OAuth, `oauth` is left out.
 */
export function appCredentialsFromMain(
  main: FromMain,
): Pick<WorkspaceInput, "apps"> {
  const { connections } = main.client.appCredentials;
  const hasOAuth = main.state.current().credentials.oauth !== undefined;
  return {
    apps: {
      connections,
      // The connection goes last: an app whose keys or tokens couldn't be
      // taken away is still connected.
      forget: async (slug) => {
        await forgetAppKeys(slug);
        await forgetAppSignIn(slug);
        await connections.remove(slug);
      },
      getCredentials: readAppKeys,
      ...(hasOAuth && {
        oauth: { ...credentialsReads(main.state), store: storedSignIns },
      }),
      saveCredentials: saveAppKeys,
      storedFor: async () => [
        ...new Set([
          ...(await appsWithKeys()),
          ...(await appsWithSignIn()),
          ...Object.keys(await connections.list()),
        ]),
      ],
    },
  };
}
