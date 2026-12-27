import type { AIGatewayModel } from "@instrument-org/ai-gateway";
import type { ModelMessage } from "ai";

import { unique } from "radashi";

import { isAnthropic } from "./is-anthropic";

// Apply cache control for Anthropic models
// Read https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching
// to understand why we're placing the cache control options the way we are
// Adapted from
// https://github.com/sst/opencode/blob/dev/packages/opencode/src/provider/transform.ts
//
// The gate is the model, not the provider: the dialects below are the
// spellings an Anthropic model takes when reached through each of those
// providers, not support for those providers' models. The OpenRouter provider
// reads the `anthropic` one. Every other model gets
// whatever prefix caching its provider does on its own, and a marker sent
// anyway is accepted and ignored where it was measured (Workers AI, GLM; see
// docs/findings/non-anthropic-models-get-no-cache-breakpoints.md).
export function addCacheControlToMessages({
  keptThroughCall,
  messages,
  model,
}: {
  /**
   * The call whose result ends the part of the conversation that later
   * requests repeat (`firstClearedThroughCall`), marked so they read it from
   * cache.
   */
  keptThroughCall?: string;
  messages: ModelMessage[];
  model: AIGatewayModel.Type;
}) {
  if (isAnthropic(model)) {
    const system = messages
      .filter((message) => message.role === "system")
      .slice(0, 2);
    const boundary = messages
      .filter(
        (message) =>
          keptThroughCall !== undefined &&
          message.role === "tool" &&
          message.content.some(
            (part) =>
              part.type === "tool-result" &&
              part.toolCallId === keptThroughCall,
          ),
      )
      .slice(0, 1);
    // Anthropic refuses a request with more than four marks.
    const final = messages
      .filter((message) => message.role !== "system")
      .slice(system.length + boundary.length > 2 ? -1 : -2);

    const providerOptions = {
      anthropic: {
        cacheControl: { type: "ephemeral" },
      },
      bedrock: {
        cachePoint: { type: "ephemeral" },
      },
      openaiCompatible: {
        cache_control: { type: "ephemeral" },
      },
    };

    for (const message of unique([...system, ...boundary, ...final])) {
      // An assistant message is marked on the message: the OpenRouter
      // provider sends its tool calls apart from its text and reads the marker
      // only from there, so one on its last part (usually a tool call) is
      // dropped. `openRouterCacheShape` moves it onto the text OpenRouter
      // honors it on.
      const shouldUseContentOptions =
        model.params.provider !== "anthropic" &&
        message.role !== "assistant" &&
        Array.isArray(message.content) &&
        message.content.length > 0;

      if (shouldUseContentOptions) {
        const lastContent = message.content.at(-1);
        if (
          lastContent &&
          typeof lastContent === "object" &&
          "type" in lastContent &&
          lastContent.type !== "tool-approval-response"
        ) {
          lastContent.providerOptions = {
            ...lastContent.providerOptions,
            ...providerOptions,
          };
          continue;
        }
      }

      message.providerOptions = {
        ...message.providerOptions,
        ...providerOptions,
      };
    }
  }
  return messages;
}
