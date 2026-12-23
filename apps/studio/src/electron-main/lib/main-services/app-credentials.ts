import { type AppCredentialsService } from "@instrument-org/workspace/workspace-host-protocol";

import { createAppsConfig } from "@/electron-main/lib/apps";

/** The apps' connections, credentials and sign-in storage. */
export function appCredentialsService(): AppCredentialsService {
  return createAppsConfig();
}
