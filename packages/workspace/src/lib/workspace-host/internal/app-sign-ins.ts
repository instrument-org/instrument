import { type } from "@orpc/server";

import {
  cancelMcpOAuth,
  isPendingAppUpdate,
  pendingMcpOAuthSlug,
} from "../../apps/mcp/oauth-flow";
import {
  type AppUpdateEnd,
  appUpdateEnded,
} from "../../apps/update-connection";
import { base } from "../../../rpc/base";

/** The sign-ins to apps that are waiting on the person, by the state their address carries. */
export const appSignIns = {
  /** Records how an app's update ended. */
  appUpdateEnded: base
    .input(type<{ ended: AppUpdateEnd; error?: string; slug: string }>())
    .handler(({ input }) =>
      appUpdateEnded(input.slug, input.ended, input.error),
    ),
  cancelMcpOAuth: base
    .input(type<{ state: string }>())
    .handler(({ input }) => cancelMcpOAuth(input.state)),
  isPendingAppUpdate: base
    .input(type<{ state: string }>())
    .handler(({ input }) => isPendingAppUpdate(input.state)),
  pendingMcpOAuthSlug: base
    .input(type<{ state: string }>())
    .handler(({ input }) => pendingMcpOAuthSlug(input.state)),
};
