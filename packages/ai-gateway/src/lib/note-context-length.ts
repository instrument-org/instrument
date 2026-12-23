import ms from "ms";
import { z } from "zod";

import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import {
  CHAT_CONTEXT_LENGTH_FLOOR,
  fetchModelContextLength,
} from "./fetch-models/local-context-length";
import { noteReportedContextLength } from "./reported-context-windows";

type Fetch = typeof globalThis.fetch;

/** How long an answer stands, since a model can be loaded again with another window. */
const ASK_AGAIN_AFTER = ms("1 minute");

const RequestSchema = z.object({ model: z.string() });

const askedAt = new Map<string, number>();

/**
 * A fetch that asks a server the person runs how large a window it loaded the
 * model with, once the model has answered a request: many load a model only
 * when it is first asked, so its list cannot say before then.
 *
 * A window below what a chat needs is left unknown. A chat's first request
 * alone nearly fills it, so a budget held to it would drop the history on
 * every step; the provider form warns about it instead.
 */
export function notingContextLength(
  config: AIGatewayProviderConfig.Type,
  fetch: Fetch,
): Fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (response.ok && typeof init?.body === "string") {
      void note(config, init.body);
    }
    return response;
  };
}

async function note(config: AIGatewayProviderConfig.Type, body: string) {
  const request = RequestSchema.safeParse(JSON.parse(body));
  if (!request.success) {
    return;
  }
  const providerId = request.data.model;
  const key = JSON.stringify([config.id, providerId]);
  const now = Date.now();
  if (now - (askedAt.get(key) ?? 0) < ASK_AGAIN_AFTER) {
    return;
  }
  askedAt.set(key, now);
  const contextLength = await fetchModelContextLength(config, providerId);
  if (
    contextLength !== undefined &&
    contextLength >= CHAT_CONTEXT_LENGTH_FLOOR
  ) {
    noteReportedContextLength(
      { params: { providerConfigId: config.id }, providerId },
      contextLength,
    );
  }
}
