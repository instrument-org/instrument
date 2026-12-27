import { type WorkspaceAppsConfig } from "../../../types";

/**
 * What a relay address is built for in `CredentialsState`, which the host
 * puts the service's name in place of: main's builders put a service's
 * name in as it is.
 */
const SERVICE = "{service}";

/**
 * The addresses main builds for an app's sign-in with OAuth
 * (`apps.oauth`), as the host reads them synchronously; absent where main
 * keeps no sign-ins.
 */
export interface CredentialsState {
  credentials: {
    oauth?: {
      /** Where a sign-in comes back to: the port main's callback server bound. */
      redirectUrl: string;
      /** `relayRedirectUrl` as main builds it, for a service named `{service}`. */
      relayRedirectUrl: string;
      /** `relayTokenUrl` as main builds it, for a service named `{service}`. */
      relayTokenUrl: string;
    };
  };
}

type SignInAddresses = Pick<
  NonNullable<WorkspaceAppsConfig["oauth"]>,
  "redirectUrl" | "relayRedirectUrl" | "relayTokenUrl"
>;

/** `CredentialsState` read from a config's own functions, as main or a test has it. */
export function credentialsStateOf(config: {
  apps: { oauth?: SignInAddresses };
}): CredentialsState {
  const { oauth } = config.apps;
  return {
    credentials: oauth
      ? {
          oauth: {
            redirectUrl: oauth.redirectUrl(),
            relayRedirectUrl: oauth.relayRedirectUrl(SERVICE),
            relayTokenUrl: oauth.relayTokenUrl(SERVICE),
          },
        }
      : {},
  };
}

/** The OAuth addresses, answered from `state`. */
export function credentialsReads(state: {
  current(): CredentialsState;
}): SignInAddresses {
  const oauth = () => {
    const now = state.current().credentials.oauth;
    if (!now) {
      throw new Error("Main keeps no sign-ins with OAuth");
    }
    return now;
  };
  return {
    redirectUrl: () => oauth().redirectUrl,
    relayRedirectUrl: (service) =>
      oauth().relayRedirectUrl.replaceAll(SERVICE, () => service),
    relayTokenUrl: (service) =>
      oauth().relayTokenUrl.replaceAll(SERVICE, () => service),
  };
}
