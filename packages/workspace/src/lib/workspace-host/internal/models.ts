import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import {
  type DefaultChoiceTime,
  type DefaultingAccount,
  type DefaultReplacing,
  endDefaultModelStandIn,
  isDefaultModelChosen,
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
  /** Forgets that an account was turned off, as signing out of it does, so a sign-in again starts it on. */
  forgetTurnedOff: base
    .input(type<{ id: string }>())
    .handler(async ({ input }) => {
      await setConnectionEnabled(input.id, true);
    }),
  /** Takes away the model used only until a plan starts, once one runs the model it stands in for (`endDefaultModelStandIn`). */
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
  /** Makes an account's model the default, answering its name (`setAccountDefaultModel`). */
  setAccountDefault: base
    .input(
      type<{
        accountId?: string;
        isFound?: boolean;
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
        leavesUnset?: boolean;
        replacing: DefaultReplacing;
      }>(),
    )
    .handler(async ({ input }) => {
      await readMainConnections();
      await setDefaultModel(input);
    }),
};
