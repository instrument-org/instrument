import { AI_GATEWAY_API_PATH, APP_NAME_SLUG } from "@instrument-org/shared";
import { withResolvers } from "radashi";

import { PROVIDERS_PATH } from "../constants";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";

type Fetch = typeof globalThis.fetch;

/**
 * The origin of every gateway URL. Requests reach the gateway through its
 * fetch (`inProcessFetch`), which routes by path alone; a reserved name that
 * never resolves keeps a request handed to any other fetch from leaving the
 * computer.
 */
const GATEWAY_ORIGIN = "http://ai-gateway.invalid";

/**
 * The key an SDK is given, which each requires and would otherwise read from
 * the environment (`OPENAI_API_KEY`). The gateway removes it and sets the
 * config's own (`setProviderAuthHeaders`).
 */
const GATEWAY_API_KEY = `${APP_NAME_SLUG}-ai-gateway`;

/**
 * What a request to a config's provider is made with: the gateway's route for
 * the config, the fetch that reaches the gateway, and the key an SDK sends.
 * Every model call goes through this, an SDK's factory given all three and a
 * direct request the first two.
 */
export function gatewayEndpoint(
  config: Pick<AIGatewayProviderConfig.Type, "id">,
  gatewayFetch: Fetch,
): { apiKey: string; baseURL: string; fetch: Fetch } {
  return {
    apiKey: GATEWAY_API_KEY,
    baseURL: [
      GATEWAY_ORIGIN,
      AI_GATEWAY_API_PATH,
      PROVIDERS_PATH,
      `/${config.id}`,
    ].join(""),
    fetch: gatewayFetch,
  };
}

/**
 * A fetch that hands each request to `app` in this process, as a server would.
 * The request's `signal` is the app's to watch, and canceling the reply's body
 * cancels the app's. A caller that aborts before the reply is failed at once
 * with why, as `fetch` fails it, whatever the app then answers. `duplex` lets
 * a request carry a streamed body, which `RequestInit`'s DOM type does not
 * list.
 */
export function inProcessFetch(app: {
  fetch: (request: Request) => Promise<Response> | Response;
}): Fetch {
  return async (input, init) => {
    const streaming = { ...init, duplex: "half" as const };
    const request = new Request(input, streaming);
    const { signal } = request;
    signal.throwIfAborted();
    const reply = Promise.resolve(app.fetch(request));
    const givenUp = withResolvers<never>();
    const giveUp = () => {
      givenUp.reject(signal.reason);
      // Nobody reads a reply that comes after this.
      reply
        .then((late) => late.body?.cancel(signal.reason))
        .catch(() => undefined);
    };
    signal.addEventListener("abort", giveUp, { once: true });
    try {
      return await Promise.race([reply, givenUp.promise]);
    } finally {
      signal.removeEventListener("abort", giveUp);
    }
  };
}
