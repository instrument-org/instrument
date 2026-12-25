import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { createAppsConfig } from "@/electron-main/lib/apps";

/** The apps' connections, credentials and sign-in storage. */
export function appCredentialsInput(): Pick<WorkspaceInput, "apps"> {
  return { apps: createAppsConfig() };
}
