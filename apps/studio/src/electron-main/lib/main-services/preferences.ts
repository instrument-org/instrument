import { type PreferencesService } from "@instrument-org/workspace/workspace-host-protocol";

import { agentSettings } from "@/electron-main/lib/agent-settings";

/** The agent's settings. */
export function preferencesService(): Required<PreferencesService> {
  return { appSettings: agentSettings };
}
