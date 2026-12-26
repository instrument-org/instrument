import { type WorkspaceInput } from "../../workspace";
import { credentialsReads } from "../main-state/credentials";
import { type FromMain } from "./from-main";

/**
 * The apps' connections, keys and sign-ins, as the host reaches them
 * through main: the stores through main's service, and the sign-in
 * addresses from the host's copy of main's state. Where main keeps no
 * sign-ins with OAuth, `oauth` is left out, as main leaves it out of its
 * service.
 */
export function appCredentialsFromMain(
  main: FromMain,
): Pick<WorkspaceInput, "apps"> {
  const apps = main.client.appCredentials;
  const hasOAuth = main.state.current().credentials.oauth !== undefined;
  return {
    apps: {
      connections: apps.connections,
      forget: apps.forget,
      getCredentials: apps.getCredentials,
      ...(hasOAuth && {
        oauth: { ...credentialsReads(main.state), store: apps.oauth.store },
      }),
      storedFor: apps.storedFor,
    },
  };
}
