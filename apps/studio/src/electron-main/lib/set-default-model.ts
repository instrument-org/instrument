import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";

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
 * Puts back the model new chats started on before the trial ended, once the
 * account has a plan that runs it. Only where the default stands in for it:
 * one the person chose in the meantime stays.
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

/**
 * Makes the Claude account's model the default, as signing in to it is
 * asked for to use its plan: the one named or the first. Answers with the
 * model's name, so the sign-in can say what changed.
 */
export async function setClaudeAccountDefaultModel({
  accountId,
}: { accountId?: string } = {}): Promise<string | undefined> {
  return hostModels().setAccountDefault({
    ...(accountId !== undefined && { accountId }),
    provider: "claude",
  });
}

/**
 * Picks a default model from what the connections list. `replacing` says
 * which chosen default it may replace: any, only one of ours, or none.
 * `atLaunch` leaves more app-set defaults where they are.
 */
export async function setDefaultModel(choice: {
  atLaunch?: boolean;
  replacing: "anything" | "nothing" | "ours";
}): Promise<void> {
  try {
    await hostModels().setDefault(choice);
  } catch (error) {
    reportUnlessNotStarted(error);
  }
}

/**
 * Saves the model the person picked, or sent a new chat with, as the
 * default, and answers whether that changed it. `standsInFor` is the
 * Instrument model it takes the place of only until a plan starts.
 */
export async function saveDefaultModelAsPerson(
  modelURI: AIGatewayModelURI.Type,
  { standsInFor }: { standsInFor?: AIGatewayModelURI.Type } = {},
): Promise<boolean> {
  return hostModels().saveDefaultAsPerson({
    modelURI,
    ...(standsInFor && { standsInFor }),
  });
}

/** The model new chats start on. */
export async function effectiveDefaultModelURI(): Promise<
  AIGatewayModelURI.Type | undefined
> {
  return hostModels().effectiveDefault();
}
