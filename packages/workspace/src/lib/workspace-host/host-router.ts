import { mapEventIterator } from "@orpc/client";
import { createRouterClient, type RouterClient } from "@orpc/server";

import { type WorkspaceRPCContext } from "../../rpc/base";
import { router as workspaceRouter } from "../../rpc";
import { crossPort } from "./crosses-port";
import { hostInternalRouter } from "./internal";

/**
 * Everything main asks of the running workspace: what a window asks
 * (`workspace`) and what only main may (`internal`).
 */
export const hostRouter = {
  internal: hostInternalRouter,
  workspace: workspaceRouter,
};

export type HostClient = RouterClient<typeof hostRouter>;

/**
 * A client of the workspace running in this process, over its context.
 * Outside production each call's input, its answer and each item of an
 * answer that is a stream cross as they would to another process
 * (`crossPort`): checked to be what the RPC serializer carries, then
 * copied, so a procedure that would not cross a port, or that leans on
 * sharing a value with its caller, fails here first.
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
              const output = await options.next({
                ...options,
                input: crossPort(options.input, `The input of ${where}`),
              });
              if (!isStream(output)) {
                return crossPort(output, `The answer of ${where}`);
              }
              return mapEventIterator(output, {
                error: (error) => Promise.resolve(error),
                value: (item) =>
                  Promise.resolve(crossPort(item, `An item of ${where}`)),
              });
            },
          ],
  });
}

function isStream(value: unknown): value is AsyncIterator<unknown> {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}
