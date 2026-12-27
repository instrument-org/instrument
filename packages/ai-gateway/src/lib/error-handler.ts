import { isExpectedNetworkError } from "@instrument-org/shared";
import { type ErrorHandler } from "hono";

import { type AIGatewayEnv } from "../types";

/**
 * A throw anywhere in the gateway (the proxy unable to build its request, a
 * provider unreachable) would otherwise answer with Hono's bare
 * "Internal Server Error", and the client would retry it, log it, and show it
 * with the cause gone. The body carries the message in the shape the
 * workspace reads back out of an `APICallError`, which both SDK error schemas
 * accept, and the exception reaches the host's reporter, unless the provider
 * could not be reached at all: that is the network, or a server on this
 * computer that is not running, and the chat already says it couldn't connect.
 * A request its caller gave up on is not reported either: the throw is the
 * request ending, and nobody reads the answer.
 */
export const gatewayErrorHandler: ErrorHandler<AIGatewayEnv> = (error, c) => {
  if (!c.req.raw.signal.aborted && !isExpectedNetworkError(error)) {
    c.var.captureException(error);
  }
  return c.json(
    { error: { message: error.message, type: "gateway_error" }, type: "error" },
    500,
  );
};
