import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

import { type AIGatewayEnv } from "../types";
import { gatewayErrorHandler } from "./error-handler";

function hostThrowing(error: Error) {
  const captureException = vi.fn();
  const gateway = new Hono<AIGatewayEnv>().basePath("/gateway");
  gateway.onError(gatewayErrorHandler);
  gateway.get("/boom", () => {
    throw error;
  });
  // Mounted the way the workspace server mounts it: a middleware on the host
  // supplies the variables, and route() carries the sub-app's error handler.
  const host = new Hono<AIGatewayEnv>();
  host.use("/gateway/*", async (c, next) => {
    c.set("captureException", captureException);
    await next();
  });
  host.route("/", gateway);
  return { captureException, host };
}

describe("gatewayErrorHandler", () => {
  it("answers a throw with the cause in the body and reports it", async () => {
    const { captureException, host } = hostThrowing(
      new TypeError(
        "RequestInit: duplex option is required when sending a body.",
      ),
    );

    const response = await host.request("/gateway/boom");

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchInlineSnapshot(`
      {
        "error": {
          "message": "RequestInit: duplex option is required when sending a body.",
          "type": "gateway_error",
        },
        "type": "error",
      }
    `);
    expect(captureException).toHaveBeenCalledWith(expect.any(TypeError));
  });

  it("answers a provider that refused the connection without reporting it", async () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED"), {
      code: "ECONNREFUSED",
    });
    const { captureException, host } = hostThrowing(
      new TypeError("fetch failed", { cause: refused }),
    );

    const response = await host.request("/gateway/boom");

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { message: "fetch failed" },
    });
    expect(captureException).not.toHaveBeenCalled();
  });

  it("does not report a request its caller gave up on", async () => {
    const givenUp = AbortSignal.abort("manual");
    const { captureException, host } = hostThrowing(
      new DOMException("This operation was aborted", "AbortError"),
    );

    await host.request("/gateway/boom", { signal: givenUp });

    expect(captureException).not.toHaveBeenCalled();
  });
});
