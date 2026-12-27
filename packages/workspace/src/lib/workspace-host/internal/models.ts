import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import {
  type DefaultChoiceTime,
  type DefaultingAccount,
  type DefaultReplacing,
  effectiveDefaultModelURI,
  endDefaultModelStandIn,
  isDefaultModelChosen,
  saveDefaultModelAsPerson,
  setAccountDefaultModel,
  setDefaultModel,
} from "../../model-access/default-model";
import { setConnectionEnabled } from "../../model-access/provider-connections";
import { getWorkspaceConfig } from "../../workspace-config";

/**
 * Asks main for the connections it signs in to, taken into the host's copy
 * of main's state, so a default model call reads the connection and the
 * sign-in main changed just before it asked, the answer coming after
 * everything main told the host before it (`stampInboxSeq`).
 */
async function readMainConnections(): Promise<void> {
  await getWorkspaceConfig().mainConnections?.();
}

/**
 * The default model, as main's sign-ins, billing and launch move it, and
 * the accounts main signs out of. Each default model call starts by asking
 * main for its connections (`readMainConnections`).
 */
export const models = {
  /** The model a new chat starts on (`effectiveDefaultModelURI`). */
  effectiveDefault: base.handler(async () => {
    await readMainConnections();
    return effectiveDefaultModelURI();
  }),
  /** Forgets that an account was turned off, as signing out of it does, so a sign-in again starts it on. */
  forgetTurnedOff: base
    .input(type<{ id: string }>())
    .handler(async ({ input }) => {
      await setConnectionEnabled(input.id, true);
    }),
  /** Puts back the model the default stands in for, once a plan runs it (`endDefaultModelStandIn`). */
  endDefaultStandIn: base
    .input(type<{ account: { state: string; tier: string } }>())
    .handler(async ({ input }) => {
      await readMainConnections();
      await endDefaultModelStandIn(input.account);
    }),
  /** Whether the default counts as chosen (`isDefaultModelChosen`). */
  isDefaultChosen: base
    .input(type<{ when: DefaultChoiceTime }>())
    .handler(async ({ input }) => {
      await readMainConnections();
      return isDefaultModelChosen(input.when);
    }),
  /** Saves the model the person picked as the default, answering whether it changed (`saveDefaultModelAsPerson`). */
  saveDefaultAsPerson: base
    .input(
      type<{
        modelURI: AIGatewayModelURI.Type;
        standsInFor?: AIGatewayModelURI.Type;
      }>(),
    )
    .handler(async ({ input }) => {
      await readMainConnections();
      return saveDefaultModelAsPerson(input.modelURI, {
        standsInFor: input.standsInFor,
      });
    }),
  /** Makes an account's model the default, answering its name (`setAccountDefaultModel`). */
  setAccountDefault: base
    .input(
      type<{
        accountId?: string;
        provider: DefaultingAccount;
      }>(),
    )
    .handler(async ({ input }) => {
      await readMainConnections();
      return setAccountDefaultModel(input);
    }),
  /** Picks a default from what the connections list (`setDefaultModel`). */
  setDefault: base
    .input(
      type<{
        atLaunch?: boolean;
        replacing: DefaultReplacing;
      }>(),
    )
    .handler(async ({ input }) => {
      await readMainConnections();
      await setDefaultModel(input);
    }),
};
