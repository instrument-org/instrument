import {
  claudeAccountIdentities,
  claudeAccountsRead,
} from "@/electron-main/lib/claude-account";
import {
  mainProviderConfigs,
  signedOutProviderConfigIds,
} from "@/electron-main/lib/get-ai-provider-configs";
import { publisher } from "@/electron-main/rpc/publisher";
import { modelsStateOf } from "@instrument-org/workspace/workspace-host-main";
import { type ModelsState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";

/**
 * Main's events after which its connections or the accounts signed out may
 * have changed: the host telling of its connections, the Instrument
 * sign-in, each account's sign-in or token, and an account signed out
 * without the person asking (the notices).
 */
const CHANGE_EVENTS = [
  "chatgpt-account.updated",
  "claude-account.updated",
  "grok-account.updated",
  "notices.updated",
  "provider-config.updated",
  "session.apiBearerToken.updated",
] as const;

/** The connections main signs in to and the Claude accounts signed out, as main reads them now. */
function modelsNow(): ModelsState {
  return modelsStateOf({
    claudeAccount: {
      identities: claudeAccountIdentities,
      isRead: claudeAccountsRead,
    },
    getAIProviderConfigs: mainProviderConfigs,
    modelRoutes: { unavailable: signedOutProviderConfigIds },
  });
}

/**
 * Main's state of the model connections, as the host reads it: read again
 * after any of `CHANGE_EVENTS`, and after each call to main that may
 * change it with no event (`check`).
 */
export const modelsState = readOnChange<ModelsState>({
  onChange: (readSoon) => {
    const stops = CHANGE_EVENTS.map((event) =>
      publisher.subscribe(event, readSoon),
    );
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  },
  read: modelsNow,
  readChecked: modelsNow,
});
