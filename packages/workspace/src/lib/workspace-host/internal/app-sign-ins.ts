import { type } from "@orpc/server";

import { cancelMcpOAuth, pendingMcpOAuthSlug } from "../../apps/mcp/oauth-flow";
import { base } from "../../../rpc/base";

/** The sign-ins to apps that are waiting on the person, by the state their address carries. */
export const appSignIns = {
  cancelMcpOAuth: base
    .input(type<{ state: string }>())
    .handler(({ input }) => cancelMcpOAuth(input.state)),
  /** The app the parked sign-in with this state belongs to, if one waits. */
  pendingSignIn: base
    .input(type<{ state: string }>())
    .handler(({ input }) => pendingMcpOAuthSlug(input.state)),
};
