import { mapEventIterator } from "@orpc/client";
import { createRouterClient } from "@orpc/server";

import {
  type HostClient,
  hostRouter,
} from "../../lib/workspace-host/host-router";
import { isStream } from "../../lib/workspace-host/link";
import { type WorkspaceRPCContext } from "../../rpc/base";
import { crossPort } from "./crosses-port";

/**
 * A client of the host's router served in this process over `context`, for
 * a test that calls it as main calls the host process: each call's input,
 * its answer and each item of an answer that is a stream cross as they
 * would to another process (`crossPort`), checked to be what the RPC
 * serializer carries, then copied, so a procedure that would not cross a
 * port, or that leans on sharing a value with its caller, fails here first.
 * Each call has a signal, as a call over a port always does, so a procedure
 * that falls back on something for a call with none fails here too.
 */
export function hostClientInProcess(context: WorkspaceRPCContext): HostClient {
  return createRouterClient(hostRouter, {
    context,
    interceptors: [
      async (options) => {
        const where = options.path.join(".");
        const output = await options.next({
          ...options,
          input: crossPort(options.input, `The input of ${where}`),
          signal: options.signal ?? new AbortController().signal,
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
