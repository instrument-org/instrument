import { type } from "@orpc/server";

import {
  forgetAccount,
  publishAppSignIns,
  recordConnection,
} from "../../apps/connection";
import { namedAppAccounts } from "../../apps/elsewhere";
import { type AppSlug } from "../../apps/manifest";
import {
  completeMcpOAuth,
  pendingMcpOAuthSlug,
} from "../../apps/mcp/oauth-flow";
import { checkAppSignIns } from "../../apps/sign-in-lost";
import { grokPlanSignedInHere, grokPlanSwitchedOnHere } from "../../apps/x-app";
import { base } from "../../../rpc/base";

/** How main records an app's sign-ins and connections. */
export const appConnections = {
  /** Asks each connected app whether its sign-in still holds; answers the ones that lost it. */
  checkAppSignIns: base.handler(() => checkAppSignIns()),
  /**
   * Finishes the parked sign-in `state` names with the code the provider
   * sent back: the app signed in, or why it could not be, or `expired` where
   * no sign-in waits on `state` (an old tab, or a second callback for one
   * another callback already took).
   */
  completeMcpOAuth: base
    .input(type<{ code: string; state: string }>())
    .handler(async ({ input }) => {
      // Read and taken in the same tick: the first of two callbacks at once
      // takes the sign-in, and the other finds none.
      if (pendingMcpOAuthSlug(input.state) === undefined) {
        return { expired: true as const };
      }
      const result = await completeMcpOAuth(input);
      if (result.isOk()) {
        return { connected: result.value };
      }
      // What the connection threw stays here: main reads only the message.
      const { message, reason } = result.error;
      return { error: { message, reason } };
    }),
  /** Drops the account an app is signed in as here, for a key that may reach another. */
  forgetAccount: base
    .input(type<{ slug: AppSlug }>())
    .handler(({ input }) => forgetAccount(input.slug)),
  /** A Grok plan signed in here, which X's search runs on: answers the X app it set up, if any. */
  grokPlanSignedInHere: base.handler(() => grokPlanSignedInHere()),
  /** A Grok account switched on in Settings, which every X app here hears. */
  grokPlanSwitchedOnHere: base.handler(() => grokPlanSwitchedOnHere()),
  /** Every account the workspace's apps are named with, on this computer and the others. */
  namedAppAccounts: base.handler(() => namedAppAccounts()),
  /** Writes where each app stands on this computer, for the workspace's other computers. */
  publishAppSignIns: base.handler(() => publishAppSignIns()),
  /** Records where an app's connection moved, keeping what the patch does not name. */
  recordConnection: base
    .input(
      type<{
        patch: Parameters<typeof recordConnection>[1];
        slug: string;
      }>(),
    )
    .handler(({ input }) => recordConnection(input.slug, input.patch)),
};
