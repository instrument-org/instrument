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
import { whenInboxApplied } from "../crossing";

/**
 * The default model, as main's sign-ins, billing and launch move it, and
 * the accounts main signs out of. Each default model call starts once the inbox has applied batch `atInboxSeq`, the last main
 * had told when it asked, so it reads the connections, the sign-in and the
 * stored default main changed just before.
 */
export const models = {
  /** The model a new chat starts on (`effectiveDefaultModelURI`). */
  effectiveDefault: base
    .input(type<{ atInboxSeq: number }>())
    .handler(async ({ input }) => {
      await whenInboxApplied(input.atInboxSeq);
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
    .input(
      type<{ account: { state: string; tier: string }; atInboxSeq: number }>(),
    )
    .handler(async ({ input }) => {
      await whenInboxApplied(input.atInboxSeq);
      endDefaultModelStandIn(input.account);
    }),
  /** Whether the default counts as chosen (`isDefaultModelChosen`). */
  isDefaultChosen: base
    .input(type<{ atInboxSeq: number; when: DefaultChoiceTime }>())
    .handler(async ({ input }) => {
      await whenInboxApplied(input.atInboxSeq);
      return isDefaultModelChosen(input.when);
    }),
  /** Saves the model the person picked as the default, answering whether it changed (`saveDefaultModelAsPerson`). */
  saveDefaultAsPerson: base
    .input(
      type<{
        atInboxSeq: number;
        modelURI: AIGatewayModelURI.Type;
        standsInFor?: AIGatewayModelURI.Type;
      }>(),
    )
    .handler(async ({ input }) => {
      await whenInboxApplied(input.atInboxSeq);
      return saveDefaultModelAsPerson(input.modelURI, {
        standsInFor: input.standsInFor,
      });
    }),
  /** Makes an account's model the default, answering its name (`setAccountDefaultModel`). */
  setAccountDefault: base
    .input(
      type<{
        accountId?: string;
        atInboxSeq: number;
        provider: DefaultingAccount;
      }>(),
    )
    .handler(async ({ input: { atInboxSeq, ...account } }) => {
      await whenInboxApplied(atInboxSeq);
      return setAccountDefaultModel(account);
    }),
  /** Picks a default from what the connections list (`setDefaultModel`). */
  setDefault: base
    .input(
      type<{
        atInboxSeq: number;
        atLaunch?: boolean;
        replacing: DefaultReplacing;
      }>(),
    )
    .handler(async ({ input: { atInboxSeq, ...choice } }) => {
      await whenInboxApplied(atInboxSeq);
      await setDefaultModel(choice);
    }),
};
