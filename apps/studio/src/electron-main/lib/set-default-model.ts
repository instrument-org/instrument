import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";

import { captureServerException } from "./capture-server-exception";
import {
  hostClientAfterInbox,
  isWorkspaceNotStarted,
} from "./workspace-host-client";

/**
 * The default model as the host works it out and moves it
 * (`internal.models`), asked once the host has what main told it before the
 * call: the connections, the sign-in and the stored default.
 */
async function hostModels() {
  const { client, inboxSeq } = await hostClientAfterInbox();
  return { atInboxSeq: inboxSeq, models: client.internal.models };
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
    const { atInboxSeq, models } = await hostModels();
    await models.endDefaultStandIn({ account, atInboxSeq });
  } catch (error) {
    reportUnlessNotStarted(error);
  }
}

/** Whether the default counts as chosen, so nothing the app does on its own replaces it. */
export async function isDefaultModelChosen(
  when: "connecting" | "launch",
): Promise<boolean> {
  const { atInboxSeq, models } = await hostModels();
  return models.isDefaultChosen({ atInboxSeq, when });
}

/**
 * Makes an account's model the default, as signing in to it is asked for to
 * use its plan: ChatGPT's and Grok's only for the first account of their
 * kind, Claude's for the one named or the first. Answers with the model's
 * name, so the sign-in can say what changed.
 */
async function setAccountDefaultModel(
  provider: "chatgpt" | "claude" | "grok",
  accountId: string | undefined,
): Promise<string | undefined> {
  const { atInboxSeq, models } = await hostModels();
  return models.setAccountDefault({
    ...(accountId !== undefined && { accountId }),
    atInboxSeq,
    provider,
  });
}

export function setChatGPTAccountDefaultModel({
  accountId,
}: {
  accountId: string;
}): Promise<string | undefined> {
  return setAccountDefaultModel("chatgpt", accountId);
}

export function setClaudeAccountDefaultModel({
  accountId,
}: { accountId?: string } = {}): Promise<string | undefined> {
  return setAccountDefaultModel("claude", accountId);
}

export function setGrokAccountDefaultModel({
  accountId,
}: {
  accountId: string;
}): Promise<string | undefined> {
  return setAccountDefaultModel("grok", accountId);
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
    const { atInboxSeq, models } = await hostModels();
    await models.setDefault({ ...choice, atInboxSeq });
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
  const { atInboxSeq, models } = await hostModels();
  return models.saveDefaultAsPerson({
    atInboxSeq,
    modelURI,
    ...(standsInFor && { standsInFor }),
  });
}

/** The model new chats start on. */
export async function effectiveDefaultModelURI(): Promise<
  AIGatewayModelURI.Type | undefined
> {
  const { atInboxSeq, models } = await hostModels();
  return models.effectiveDefault({ atInboxSeq });
}
