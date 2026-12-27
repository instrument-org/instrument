import { type } from "@orpc/server";

import { startSignIn, stopSignIn } from "../../apps/mcp/oauth-flow";
import { crossingConnectionError } from "./apps";
import { keyBase } from "../../../rpc/key-base";

/** The sign-ins to apps with OAuth, from the press that starts one. */
export const appSignIns = {
  /** Starts a sign-in to an app (`startSignIn`), or answers why it could not start. */
  start: keyBase
    .input(type<Omit<Parameters<typeof startSignIn>[0], "lapseMs">>())
    .handler(async ({ input }) => {
      const started = await startSignIn(input);
      return started.isOk()
        ? started.value
        : {
            error: crossingConnectionError(started.error),
            kind: "failed" as const,
          };
    }),
  /** Stops the sign-in an app has under way (`stopSignIn`). */
  stop: keyBase
    .input(type<{ slug: string }>())
    .handler(({ input }) => stopSignIn(input.slug)),
};
