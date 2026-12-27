import { type AppCredentialsService } from "@instrument-org/workspace/workspace-host-protocol";

import { appConnectionStore } from "@/electron-main/stores/workspace/app-connections";

/** Where each app stands on this computer. */
export function appCredentialsService(): AppCredentialsService {
  return { connections: appConnectionStore };
}
