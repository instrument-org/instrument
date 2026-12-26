import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { credentialsReads } from "../main-state/credentials";
import { type FromMain } from "./from-main";
import { rowsFromMain } from "../crossing";
import { appCredentialsRows } from "../protocol";

/**
 * The apps' connections, keys and sign-ins, as the host reaches them
 * through main: the stores over the link, and the sign-in addresses from
 * the host's copy of main's state. Where main keeps no sign-ins with OAuth,
 * `oauth` is left out, as main leaves it out of its own config.
 */
export function appCredentialsFromMain(
  main: FromMain,
): Pick<WorkspaceInput, "apps"> {
  const { apps } = rowsFromMain<WorkspaceConfig, typeof appCredentialsRows>(
    appCredentialsRows,
    main.config,
    main.say,
  );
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
