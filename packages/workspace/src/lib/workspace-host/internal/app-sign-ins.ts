import { type } from "@orpc/server";

import {
  cancelMcpOAuth,
  cancelSignInOf,
  pendingMcpOAuthSlug,
} from "../../apps/mcp/oauth-flow";
import { base } from "../../../rpc/base";
import { keyBase } from "./key-base";

/** The sign-ins to apps that are waiting on the person, by the state their address carries. */
export const appSignIns = {
  cancelMcpOAuth: base
    .input(type<{ state: string }>())
    .handler(({ input }) => cancelMcpOAuth(input.state)),
  /** Abandons the sign-in waiting for an app, answering whether one was. */
  cancelSignInOf: keyBase
    .input(type<{ slug: string }>())
    .handler(({ input }) => cancelSignInOf(input.slug)),
  /** The app the parked sign-in with this state belongs to, if one waits. */
  pendingSignIn: base
    .input(type<{ state: string }>())
    .handler(({ input }) => pendingMcpOAuthSlug(input.state)),
};
