import { captureServerException } from "./capture-server-exception";
import { hostClient, isWorkspaceNotStarted } from "./workspace-host-client";

/**
 * The default model as the host works it out and moves it
 * (`internal.models`), each call asking main again for the connections and
 * the sign-in, so it reads what main changed before the call.
 */
function hostModels() {
  return hostClient().internal.models;
}

/** A move of the default that fails is left for the next one; only one other than the workspace not having started is reported. */
function reportUnlessNotStarted(error: unknown) {
  if (!isWorkspaceNotStarted(error)) {
    captureServerException(error);
  }
}

/**
 * Takes away the model new chats start on only until a plan starts, once the
 * account has one, so the default it stood in for is used again. One the
 * person chose in the meantime stays.
 */
export async function endDefaultModelStandIn(account: {
  state: string;
  tier: string;
}): Promise<void> {
  try {
    await hostModels().endDefaultStandIn({ account });
  } catch (error) {
    reportUnlessNotStarted(error);
  }
}

/** Whether the default counts as chosen, so nothing the app does on its own replaces it. */
export async function isDefaultModelChosen(
  when: "connecting" | "launch",
): Promise<boolean> {
  return hostModels().isDefaultChosen({ when });
}

/** Makes the model of a Claude account found signed in the default. */
export async function setClaudeAccountDefaultModel(): Promise<void> {
  await hostModels().setAccountDefault({ isFound: true, provider: "claude" });
}

/**
 * Picks a default model from what the connections list. `replacing` says
 * which default it may replace: any, only one of ours, none that is chosen,
 * or none that is stored at all. `atLaunch` leaves more app-set defaults
 * where they are, and `leavesUnset` a workspace with none stored.
 */
export async function setDefaultModel(choice: {
  atLaunch?: boolean;
  leavesUnset?: boolean;
  replacing: "anything" | "nothing" | "ours" | "unset";
}): Promise<void> {
  try {
    await hostModels().setDefault(choice);
  } catch (error) {
    reportUnlessNotStarted(error);
  }
}
