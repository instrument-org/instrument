import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { platformApiOriginFromLegacy } from "@/shared/platform-api-server";
import { APP_DOMAIN } from "@instrument-org/shared";

const STAGING_API_BASE_URL = `https://staging.api.${APP_DOMAIN}`;

/**
 * Our API as an app's sign-in with Instrument's own client reaches it, for
 * the whole launch: its relay, which passes the browser on to the loopback
 * port the state names, and where the code is redeemed and the token
 * refreshed when the API holds the client's secret, since the vendor checks
 * the code against the redirect it was sent to. The vendor takes only the
 * https addresses registered with it, so production and staging relay on the
 * current domain, an API named by its earlier domain's address relays on the
 * current one, and an API running on this machine borrows staging's relay.
 */
export function signInRelay(): string {
  const api = URL.parse(platformApiBaseUrl());
  if (api?.protocol !== "https:") {
    return STAGING_API_BASE_URL;
  }
  return platformApiOriginFromLegacy(api.origin) ?? api.origin;
}
