import { createRouterClient, type RouterClient } from "@orpc/server";

import { type WorkspaceRPCContext } from "../../rpc/base";
import { router as workspaceRouter } from "../../rpc";
import { assertCrossesPort } from "./crosses-port";
import { hostInternalRouter } from "./internal";

/**
 * Everything main asks of the running workspace: what a window asks
 * (`workspace`) and what only main may (`internal`).
 */
const hostRouter = {
  internal: hostInternalRouter,
  workspace: workspaceRouter,
};

export type HostClient = RouterClient<typeof hostRouter>;

/**
 * A client of the workspace running in this process, over its context.
 * Outside production each call's input and answer are checked to be what a
 * message to another process can carry, so a procedure that would not cross
 * a port fails here first. An answer that is a stream is not checked.
 */
export function hostClientInProcess(context: WorkspaceRPCContext): HostClient {
  return createRouterClient(hostRouter, {
    context,
    interceptors:
      process.env.NODE_ENV === "production"
        ? []
        : [
            async (options) => {
              const where = options.path.join(".");
              assertCrossesPort(options.input, `The input of ${where}`);
              const output = await options.next();
              if (!isStream(output)) {
                assertCrossesPort(output, `The answer of ${where}`);
              }
              return output;
            },
          ],
  });
}

function isStream(value: unknown): boolean {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}
