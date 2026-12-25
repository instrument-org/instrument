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
  /**
   * The app a parked sign-in belongs to and whether it is the app's update,
   * read together: a second callback tearing the flow down cannot come
   * between the two.
   */
  pendingSignIn: base.input(type<{ state: string }>()).handler(({ input }) => {
    const slug = pendingMcpOAuthSlug(input.state);
    return slug === undefined
      ? undefined
      : { isUpdate: isPendingAppUpdate(input.state), slug };
  }),
};
