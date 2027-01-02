import {
  STREAM_ENDED_EARLY_CODE,
  STREAM_ENDED_EARLY_MESSAGE,
} from "@instrument-org/shared";
import { APICallError, StreamProviderError } from "ai";
import { describe, expect, it } from "vitest";

import {
  classifyProviderError,
  type ProviderErrorClassification,
  refusesImageInput,
  refusesOneFile,
} from "./classify-provider-error";

const endedEarlyEvent = {
  error: {
    code: STREAM_ENDED_EARLY_CODE,
    message: STREAM_ENDED_EARLY_MESSAGE,
    type: "server_error",
  },
  sequence_number: 1,
  type: "error",
};

function apiCallError({
  message = "",
  responseBody,
  statusCode,
}: {
  message?: string;
  responseBody?: string;
  statusCode?: number;
}) {
  return new APICallError({
    message,
    requestBodyValues: {},
    responseBody,
    statusCode,
    url: "https://example.com/v1/messages",
  });
}

// Every body and message here is one a provider was recorded producing. Adding
// a case means adding the string that provoked it, not a plausible-looking one.
const cases: {
  error: unknown;
  expected: ProviderErrorClassification;
  name: string;
}[] = [
  {
    error: new Error("socket hang up"),
    expected: { evidence: "none", kind: "unknown" },
    name: "an error the SDK did not raise",
  },
  {
    // Recorded from a ChatGPT account with the app switched off in ChatGPT's
    // usage settings: the stream opened, then carried this, and the SDK
    // raised it under a 400.
    error: apiCallError({
      message:
        "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.",
      responseBody:
        '{"type":"error","sequence_number":2,"error":{"type":"invalid_request_error","code":"subscription_sharing_usage_limit_exceeded","message":"The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.","param":null}}',
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "usage-limit" },
    name: "a ChatGPT account's usage limit inside a stream",
  },
  // Our own platform's refusals, as its gateway sends them (apps/api in the
  // internal repo, `TypedError`).
  {
    error: apiCallError({
      message: "Payment Required",
      responseBody:
        '{"error":{"code":"subscription-required","message":"Your free trial has ended. Choose a plan to keep going.","retryable":false,"reason":"trial-ended"}}',
      statusCode: 402,
    }),
    expected: { evidence: "structured", kind: "usage-limit" },
    name: "our platform's 402 subscription-required",
  },
  {
    error: apiCallError({
      message: "Too Many Requests",
      responseBody:
        '{"error":{"code":"usage-limit-exceeded","message":"Usage limit reached. It resets at 2026-10-03T23:00:00.000Z.","retryable":false,"resetsAt":"2026-10-03T23:00:00.000Z","window":"5h","windows":[{"key":"5h","percentUsed":100,"resetsAt":"2026-10-03T23:00:00.000Z"}]}}',
      statusCode: 429,
    }),
    expected: { evidence: "structured", kind: "usage-limit" },
    name: "our platform's 429 usage-limit-exceeded",
  },
  {
    error: apiCallError({
      message: "Too Many Requests",
      responseBody:
        '{"error":{"code":"concurrency-limit","message":"Too many requests are running at once. Try again when one ends.","retryable":true}}',
      statusCode: 429,
    }),
    expected: { evidence: "structured", kind: "rate-limit" },
    name: "our platform's 429 concurrency-limit",
  },
  {
    error: apiCallError({
      message: "Service Unavailable",
      responseBody:
        '{"error":{"code":"meter-unavailable","message":"Usage could not be checked. Please try again shortly.","retryable":true}}',
      statusCode: 503,
    }),
    expected: { evidence: "structured", kind: "transient" },
    name: "our platform's 503 meter-unavailable",
  },
  {
    error: apiCallError({ message: "Unauthorized", statusCode: 401 }),
    expected: { evidence: "status", kind: "auth" },
    name: "401",
  },
  {
    error: apiCallError({ message: "Forbidden", statusCode: 403 }),
    expected: { evidence: "status", kind: "auth" },
    name: "403",
  },
  {
    // The status settles this before the generic "too many tokens" overflow
    // pattern can claim it.
    error: apiCallError({
      message: "Too many tokens, please wait before trying again.",
      statusCode: 429,
    }),
    expected: { evidence: "status", kind: "rate-limit" },
    name: "throttling that talks about tokens",
  },
  {
    // A Grok account with no subscription, as xAI answered one on 2026-10-19.
    error: apiCallError({
      message:
        "resource-exhausted: Too many requests for team t and model grok-4.7. Your team's rate limit is — Requests per Minute (actual/limit): 0/0. Your rate limit tier is determined based on your historical API spend.",
      statusCode: 429,
    }),
    expected: { evidence: "prose", kind: "auth" },
    name: "an xAI allowance of zero requests a minute",
  },
  {
    error: apiCallError({ message: "Payload Too Large", statusCode: 413 }),
    expected: { evidence: "status", kind: "context-overflow" },
    name: "413",
  },
  {
    // Seen running the evals: the account ran dry mid-suite. The body puts the
    // code in as a number, which `structuredCodes` deliberately ignores, so the
    // status is the only thing naming this.
    error: apiCallError({
      message:
        "This request requires more credits, or fewer max_tokens. You requested up to 32000 tokens, but can only afford 3338.",
      responseBody: JSON.stringify({
        error: {
          code: 402,
          message:
            "This request requires more credits, or fewer max_tokens. You requested up to 32000 tokens, but can only afford 3338.",
        },
      }),
      statusCode: 402,
    }),
    expected: { evidence: "status", kind: "auth" },
    name: "OpenRouter short of credits for one request",
  },
  // Anthropic's words for a spent balance, from its page on the API credits
  // a subscription includes. That page names no status, and its errors page
  // gives 402 `billing_error` for billing problems, so both are read.
  ...(
    [
      [400, "invalid_request_error", "prose"],
      [402, "billing_error", "structured"],
    ] as const
  ).map(([statusCode, type, evidence]) => {
    const message =
      "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";
    return {
      error: apiCallError({
        message,
        responseBody: JSON.stringify({
          error: { message, type },
          type: "error",
        }),
        statusCode,
      }),
      expected: { evidence, kind: "usage-limit" } as const,
      name: `an Anthropic key's spent balance on a ${statusCode}`,
    };
  }),
  {
    error: apiCallError({
      responseBody: JSON.stringify({
        error: {
          code: "context_length_exceeded",
          message:
            "This model's maximum context length is 128000 tokens. However, your messages resulted in 156789 tokens.",
          param: "messages",
          type: "invalid_request_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "context-overflow" },
    name: "OpenAI context_length_exceeded",
  },
  {
    error: apiCallError({
      responseBody: JSON.stringify({
        error: {
          code: "invalid_image",
          message: "Invalid image.",
          type: "invalid_request_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "unsendable-content" },
    name: "OpenAI invalid_image",
  },
  {
    error: apiCallError({
      responseBody: JSON.stringify({
        error: {
          message: "Rate limit reached for gpt-4o",
          type: "rate_limit_exceeded",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "rate-limit" },
    name: "a rate limit reported under a 400",
  },
  {
    error: apiCallError({
      responseBody: JSON.stringify({
        error: { message: "Overloaded", type: "overloaded_error" },
        type: "error",
      }),
      statusCode: 529,
    }),
    expected: { evidence: "structured", kind: "transient" },
    name: "Anthropic overloaded_error",
  },
  {
    error: apiCallError({
      message: "Could not process image",
      responseBody: JSON.stringify({
        error: {
          message: "Could not process image",
          type: "invalid_request_error",
        },
        type: "error",
      }),
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "unsendable-content" },
    name: "Anthropic undecodable image",
  },
  {
    error: apiCallError({
      message:
        "messages.0.content.1.image.source.base64.data: image exceeds 5 MB maximum: 6291456 bytes > 5242880 bytes",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "unsendable-content" },
    name: "Anthropic oversized image",
  },
  {
    error: apiCallError({
      message:
        "messages.0.content.0.document: The document exceeds the maximum of 100 PDF pages",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "unsendable-content" },
    name: "Anthropic over-long PDF",
  },
  {
    // Recorded from Claude Code 2026-10-31, for a PNG whose pixel data does
    // not inflate. A corrupt PDF reads the same with "a document".
    error: apiCallError({
      message:
        "API Error: an image in the conversation could not be processed and was removed. Re-read the file with a different approach if you still need it.",
      responseBody: JSON.stringify({
        error: {
          message:
            "API Error: an image in the conversation could not be processed and was removed. Re-read the file with a different approach if you still need it.",
          type: "invalid_request_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "unsendable-content" },
    name: "Claude account undecodable image",
  },
  {
    // google-gemini/gemini-cli#5064, googleapis/python-genai#505.
    error: geminiUndecodableImage(),
    expected: { evidence: "prose", kind: "unsendable-content" },
    name: "Google undecodable image",
  },
  {
    error: apiCallError({
      message:
        "The image data you provided does not represent a valid image format",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "unsendable-content" },
    name: "OpenAI undecodable image",
  },
  {
    error: apiCallError({
      message: "prompt is too long: 213462 tokens > 200000 maximum",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "Anthropic overflow",
  },
  {
    error: apiCallError({
      message:
        "The input token count (1196265) exceeds the maximum number of tokens allowed (1048575)",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "Google overflow",
  },
  {
    error: apiCallError({
      message:
        "This model's maximum prompt length is 131072 but the request contains 537812 tokens",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "x-ai overflow",
  },
  {
    error: apiCallError({
      message:
        "Please reduce the length of the messages or completion, and try again.",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "Groq overflow",
  },
  {
    // `code` is a number here, which must not cost us the message alongside it.
    error: apiCallError({
      responseBody: JSON.stringify({
        error: {
          code: 400,
          message:
            "This endpoint's maximum context length is 128000 tokens. However, you requested about 190000 tokens.",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "OpenRouter overflow, with a numeric code",
  },
  {
    error: apiCallError({
      message:
        "The input (265330 tokens) is longer than the model's context length (262144 tokens).",
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "Together overflow",
  },
  {
    error: apiCallError({ message: "400 status code (no body)" }),
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "Cerebras overflow, reported as a bare status",
  },
  {
    error: apiCallError({ message: "Internal server error", statusCode: 500 }),
    expected: { evidence: "status", kind: "transient" },
    name: "500",
  },
  {
    error: apiCallError({ message: "Request Timeout", statusCode: 408 }),
    expected: { evidence: "status", kind: "transient" },
    name: "408",
  },
  {
    error: apiCallError({
      message: "Model `gpt-9` does not exist",
      responseBody: JSON.stringify({
        error: {
          code: "model_not_found",
          message: "Model `gpt-9` does not exist",
        },
      }),
      statusCode: 404,
    }),
    expected: { evidence: "none", kind: "unknown" },
    name: "a rejection this module has no opinion about",
  },
  {
    error: apiCallError({
      message: "Bad Request",
      responseBody: "<html><body>502 Bad Gateway</body></html>",
      statusCode: 400,
    }),
    expected: { evidence: "none", kind: "unknown" },
    name: "a body that is not JSON",
  },
  {
    // Recorded from a task that hit this: HTTP 200, then one chunk carrying
    // `error`, so nothing ever raised an `APICallError`. `code` is the upstream
    // status as a number.
    error: {
      code: 429,
      message:
        "openai/gpt-5.6-luna is temporarily rate-limited upstream. Please retry shortly, or add your own key to accumulate your rate limits: https://openrouter.ai/settings/integrations",
      metadata: { error_type: "rate_limit_exceeded" },
    },
    expected: { evidence: "status", kind: "rate-limit" },
    name: "throttling reported inside a 200 stream",
  },
  {
    // The same shape with no numeric status leans on `metadata.error_type`,
    // which is where OpenRouter puts the machine-readable half.
    error: {
      message: "Provider returned error",
      metadata: { error_type: "rate_limit_exceeded" },
    },
    expected: { evidence: "structured", kind: "rate-limit" },
    name: "a streamed error carrying only an error_type",
  },
  {
    error: {
      code: 400,
      message:
        "This endpoint's maximum context length is 200000 tokens. However, you requested about 254000 tokens.",
    },
    expected: { evidence: "prose", kind: "context-overflow" },
    name: "a streamed overflow whose status is not decisive",
  },
  {
    error: {
      code: "subscription_sharing_route_not_supported",
      message: "Route not supported",
    },
    expected: { evidence: "structured", kind: "unsendable-content" },
    name: "a route the ChatGPT account does not serve",
  },
  {
    // Our own code throwing mid-stream is not a provider verdict, and must not
    // be matched against provider prose.
    error: new Error("prompt is too long"),
    expected: { evidence: "none", kind: "unknown" },
    name: "an Error that merely reads like a provider rejection",
  },
  {
    // Our gateway's event for a Responses stream that closed before any
    // output, as `@ai-sdk/openai` raises it ahead of the stream.
    error: apiCallError({
      message: STREAM_ENDED_EARLY_MESSAGE,
      responseBody: JSON.stringify(endedEarlyEvent),
      statusCode: 500,
    }),
    expected: { evidence: "structured", kind: "transient" },
    name: "a Responses stream that closed before any output",
  },
  {
    // The same event after output began, as the SDK hands it on mid-stream.
    error: new StreamProviderError({
      code: STREAM_ENDED_EARLY_CODE,
      data: endedEarlyEvent,
      message: STREAM_ENDED_EARLY_MESSAGE,
      type: "server_error",
    }),
    expected: { evidence: "structured", kind: "transient" },
    name: "a Responses stream that closed partway through its output",
  },
  // The Claude account's own codes, which `planError` in the AI gateway puts
  // on a turn Claude Code ended for that reason.
  {
    error: apiCallError({
      message: "Prompt is too long",
      responseBody: JSON.stringify({
        error: {
          message: "Prompt is too long",
          type: "claude_account_prompt_too_long",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "context-overflow" },
    name: "a Claude account turn that ended on a prompt too long",
  },
  {
    error: apiCallError({
      message: "Could not process image",
      responseBody: JSON.stringify({
        error: {
          message: "Could not process image",
          type: "claude_account_image_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "unsendable-content" },
    name: "a Claude account turn that ended on an image",
  },
  {
    error: apiCallError({
      message: "You're out of usage credits.",
      responseBody: JSON.stringify({
        error: {
          message: "You're out of usage credits.",
          type: "claude_account_credits_required",
        },
      }),
      statusCode: 402,
    }),
    expected: { evidence: "structured", kind: "usage-limit" },
    name: "a Claude account turn refused for usage credits",
  },
  // From opencode's provider-error suite, which records each one from the
  // provider named.
  {
    error: apiCallError({
      message: "Request failed",
      responseBody:
        '{"error":{"code":"insufficient_quota","message":"Request failed"}}',
      statusCode: 429,
    }),
    expected: { evidence: "structured", kind: "usage-limit" },
    name: "OpenAI's spent balance on a 429",
  },
  ...(
    [
      ["1113", "Insufficient balance or no resource package. Please recharge."],
      [
        "1308",
        "Usage limit reached for 5 hours. Your limit will reset at 2026-10-01 00:00:00",
      ],
      [
        "1310",
        "Weekly/Monthly Limit Exhausted. Your limit will reset at 2026-10-01 00:00:00",
      ],
      [
        "1311",
        "Your current subscription plan does not yet include access to glm-5",
      ],
    ] as const
  ).map(([code, message]) => ({
    error: apiCallError({
      message,
      responseBody: JSON.stringify({ error: { code, message } }),
      statusCode: 429,
    }),
    expected: { evidence: "structured", kind: "usage-limit" } as const,
    name: `z.ai's plan limit ${code} on a 429`,
  })),
  {
    error: apiCallError({
      message: "Go usage limit exceeded",
      responseBody: JSON.stringify({
        error: {
          message: "Go usage limit exceeded",
          type: "GoUsageLimitError",
        },
        type: "error",
      }),
      statusCode: 429,
    }),
    expected: { evidence: "structured", kind: "usage-limit" },
    name: "opencode Go's usage limit on a 429",
  },
  {
    error: apiCallError({
      message: "Upstream request failed: Account budget exceeded",
      responseBody: JSON.stringify({
        error: {
          message: "Upstream request failed: Account budget exceeded",
          type: "server_error",
        },
      }),
      statusCode: 429,
    }),
    expected: { evidence: "prose", kind: "usage-limit" },
    name: "opencode Zen's spent budget, named only in prose",
  },
  {
    error: apiCallError({
      message: "Tokens per minute limit exceeded - too many tokens processed.",
      responseBody:
        '{"message":"Tokens per minute limit exceeded - too many tokens processed.","type":"too_many_tokens_error","param":"quota","code":"token_quota_exceeded"}',
      statusCode: 429,
    }),
    expected: { evidence: "status", kind: "rate-limit" },
    name: "Cerebras's per-minute token throttle",
  },
  {
    error: apiCallError({
      message: "User 10s request rate limit exhausted (3 of 3).",
      responseBody:
        '{"error":{"message":"User 10s request rate limit exhausted (3 of 3).","type":"rate_limit_exceeded","code":null}}',
      statusCode: 429,
    }),
    expected: { evidence: "status", kind: "rate-limit" },
    name: "a request rate limit worded as exhausted",
  },
  {
    error: { code: 502, message: "Provider returned error" },
    expected: { evidence: "status", kind: "transient" },
    name: "OpenRouter's upstream failure inside a stream",
  },
  {
    error: {
      message: "Upstream request failed: Model is unavailable.",
      type: "server_error",
    },
    expected: { evidence: "structured", kind: "transient" },
    name: "a gateway's server_error inside a stream",
  },
  {
    error: apiCallError({
      message: "Upstream request failed: validation failed",
      responseBody: JSON.stringify({
        error: {
          message: "Upstream request failed: validation failed",
          type: "server_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "none", kind: "unknown" },
    name: "a gateway's server_error on a 400 it refused",
  },
  {
    error: apiCallError({
      message: "API key not valid. Please pass a valid API key.",
      responseBody: JSON.stringify({
        error: {
          code: 400,
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              domain: "googleapis.com",
              reason: "API_KEY_INVALID",
            },
          ],
          message: "API key not valid. Please pass a valid API key.",
          status: "INVALID_ARGUMENT",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "auth" },
    name: "Google's invalid key on a 400",
  },
  {
    error: apiCallError({
      message:
        "Incorrect API key provided. You can obtain an API key from https://console.x.ai.",
      responseBody:
        '{"code":"invalid-argument","error":"Incorrect API key provided."}',
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "auth" },
    name: "xAI's invalid key on a 400",
  },
  {
    error: apiCallError({
      message: "[1261][Prompt too long][2026092913]",
      responseBody: JSON.stringify({
        error: {
          code: "1261",
          message: "[1261][Prompt too long][2026092913]",
          type: "invalid_request_error",
        },
        type: "error",
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "context-overflow" },
    name: "z.ai's prompt length code",
  },
  ...[
    "Prompt exceeds max length",
    "Requested input length 600010 exceeds maximum input length 131071",
    "The input is longer than the model's context length trace_id: 39d8c3a5c6c91dbc8dd9055f0b37e084",
    "the request exceeds the available context size, try increasing it",
    "Input validation error: `inputs` tokens + `max_new_tokens` must be <= 131073. Given: 600035 `inputs` tokens and 16 `max_new_tokens`",
    "This text request is too large for the model's configured input limit.",
    "litellm.ContextWindowExceededError: litellm.BadRequestError: litellm._pre_call_checks: Context Window exceeded for given call. No models have context window large enough for this call.",
  ].map((message) => ({
    error: apiCallError({ message, statusCode: 400 }),
    expected: { evidence: "prose", kind: "context-overflow" } as const,
    name: `overflow worded "${message.slice(0, 40)}"`,
  })),
  {
    error: apiCallError({
      message:
        "too many tokens: max tokens must be less than or equal to 4096, the maximum output length for this model - received 1000000.",
      statusCode: 400,
    }),
    expected: { evidence: "none", kind: "unknown" },
    name: "Cohere's output limit, which a smaller context does not fix",
  },
  // Content-rule refusals, as opencode's provider-error tests record them.
  {
    error: apiCallError({
      message: "The response was filtered",
      responseBody: JSON.stringify({
        error: {
          code: "content_filter",
          innererror: {
            code: "ResponsibleAIPolicyViolation",
            content_filter_result: {},
          },
          message: "The response was filtered",
          param: "prompt",
          status: 400,
          type: null,
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "content-policy" },
    name: "Azure OpenAI's content filter on a 400",
  },
  {
    error: apiCallError({
      message: "The response was filtered",
      responseBody: JSON.stringify({
        error: {
          code: null,
          innererror: { code: "ResponsibleAIPolicyViolation" },
          message: "The response was filtered",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "content-policy" },
    name: "Azure OpenAI's content filter named only underneath",
  },
  {
    error: apiCallError({
      message:
        "Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt.",
      responseBody: JSON.stringify({
        error: {
          code: "invalid_prompt",
          message:
            "Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt.",
          param: null,
          type: "invalid_request_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "content-policy" },
    name: "OpenAI's usage-policy refusal under invalid_prompt",
  },
  {
    error: apiCallError({
      message: "Output blocked by content filtering policy",
      responseBody: JSON.stringify({
        error: {
          message: "Output blocked by content filtering policy",
          type: "invalid_request_error",
        },
        type: "error",
      }),
      statusCode: 400,
    }),
    expected: { evidence: "prose", kind: "content-policy" },
    name: "Anthropic's blocked output",
  },
  {
    error: {
      code: 403,
      message: "Your input was flagged",
      metadata: {
        error_type: "content_policy_violation",
        flagged_input: "...",
        reasons: ["violence"],
      },
    },
    expected: { evidence: "structured", kind: "content-policy" },
    name: "OpenRouter's flagged input inside a stream, on a 403",
  },
  {
    error: {
      error_type: "refusal",
      message: "Claude refused to respond",
      type: "invalid_request_error",
    },
    expected: { evidence: "structured", kind: "content-policy" },
    name: "OpenRouter's Claude refusal inside a stream",
  },
  {
    error: {
      code: "image_content_policy_violation",
      message: "Your input was flagged",
    },
    expected: { evidence: "structured", kind: "unsendable-content" },
    name: "OpenRouter's flagged image, left to the one-file recovery",
  },
  {
    error: apiCallError({
      message:
        "Green net check failed for text (input): Input data may contain inappropriate content.",
      responseBody: JSON.stringify({
        code: "DataInspectionFailed",
        message:
          "Green net check failed for text (input): Input data may contain inappropriate content.",
        request_id: "1537ecc9-6873-93f7-9865-6fe4eb1d7851",
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "content-policy" },
    name: "Alibaba Model Studio's data inspection failure",
  },
  {
    error: apiCallError({
      message:
        "Your request was rejected by the safety system. If you believe this is an error, contact us at help.openai.com and include the request ID req_123.",
      responseBody: JSON.stringify({
        error: {
          code: "moderation_blocked",
          message:
            "Your request was rejected by the safety system. If you believe this is an error, contact us at help.openai.com and include the request ID req_123.",
          moderation_details: {
            categories: ["other"],
            moderation_stage: "input",
          },
          param: null,
          type: "image_generation_user_error",
        },
      }),
      statusCode: 400,
    }),
    expected: { evidence: "structured", kind: "content-policy" },
    name: "OpenAI's moderation block",
  },
];

describe("classifyProviderError", () => {
  it.each(cases)("classifies $name", ({ error, expected }) => {
    expect(classifyProviderError(error)).toEqual(expected);
  });
});

function geminiUndecodableImage() {
  const message =
    "Unable to process input image. Please retry or report in https://developers.generativeai.google/guide/troubleshooting";
  return apiCallError({
    message,
    responseBody: JSON.stringify({
      error: { code: 400, message, status: "INVALID_ARGUMENT" },
    }),
    statusCode: 400,
  });
}

describe("refusesImageInput", () => {
  it.each([
    ["Model does not support images. Please use a model that does.", 400],
    ["image input is not supported - hint: provide the mmproj", 500],
    ["this model is missing data required for image input", 500],
    ["No endpoints found that support image input", 404],
    ["messages[1]: unknown variant `image_url`, expected `text`", 400],
    ["image_url is only supported by certain models.", 400],
    ["messages[1].content must be a string", 400],
    ["At most 0 image(s) may be provided in one request.", 400],
  ])("reads %j as taking none", (message, statusCode) => {
    expect(refusesImageInput(apiCallError({ message, statusCode }))).toBe(true);
  });

  // One format or one image is refused, and others may be taken.
  it.each([
    "This model does not support image/heic files.",
    "messages.0.content.1.image.source.base64: Could not process image",
  ])("does not read %j so", (message) => {
    expect(refusesImageInput(apiCallError({ message, statusCode: 400 }))).toBe(
      false,
    );
  });
});

describe("refusesOneFile", () => {
  it.each([
    {
      error: apiCallError({
        message:
          "messages.0.content.1.image.source.base64: Could not process image",
        responseBody: JSON.stringify({
          error: {
            message:
              "messages.0.content.1.image.source.base64: Could not process image",
            type: "invalid_request_error",
          },
        }),
        statusCode: 400,
      }),
      expected: true,
      name: "an image Anthropic could not decode",
    },
    {
      error: geminiUndecodableImage(),
      expected: true,
      name: "an image Google could not decode",
    },
    {
      error: apiCallError({
        responseBody: JSON.stringify({
          error: { code: "invalid_image_format", message: "Bad image" },
        }),
        statusCode: 400,
      }),
      expected: true,
      name: "an OpenAI image code",
    },
    {
      error: apiCallError({
        message:
          "messages.12.content.0.image.source.base64.data: At least one of the image dimensions exceed max allowed size for many-image requests: 2000 pixels",
        statusCode: 400,
      }),
      expected: false,
      name: "Anthropic's many-image dimension limit",
    },
    {
      error: apiCallError({
        responseBody: JSON.stringify({
          error: {
            details: {
              error_code: "media_processing_failed",
              paths: ["messages.0.content.0"],
            },
            message:
              "messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid.",
            type: "invalid_request_error",
          },
        }),
        statusCode: 400,
      }),
      expected: true,
      name: "a PDF Anthropic could not open",
    },
    {
      error: apiCallError({
        message: "A maximum of 100 PDF pages may be provided.",
        statusCode: 400,
      }),
      expected: false,
      name: "Anthropic's PDF page total",
    },
    {
      error: apiCallError({
        responseBody: JSON.stringify({
          error: {
            code: "subscription_sharing_unsupported_capability",
            message: "Unsupported",
          },
        }),
        statusCode: 400,
      }),
      expected: false,
      name: "the ChatGPT account's unsupported capability",
    },
    {
      error: apiCallError({ message: "Bad Request", statusCode: 400 }),
      expected: false,
      name: "a 400 nothing names",
    },
  ])("answers $expected for $name", ({ error, expected }) => {
    expect(refusesOneFile(error)).toBe(expected);
  });
});

/**
 * Rebuild what undici raises for a socket that closed: the reason lives on the
 * `cause`, as a name and a code rather than in a sentence anyone parses.
 */
function socketError(message: string, code: string) {
  const error = new Error(message);
  error.name = "SocketError";
  return Object.assign(error, { code });
}

// Nothing here is a provider verdict. The connection failed, so the request
// never reached anything that could have answered it, and what arrives is
// whatever the runtime raised on the way down.
describe("classifyProviderError, on a connection that failed", () => {
  const transportCases: { error: unknown; name: string }[] = [
    {
      // Recorded in production: a model stream that died part-way through.
      // undici reports it as a bare `TypeError`, and every frame in the stack
      // belongs to undici, so the cause is the only thing that says what broke.
      error: new TypeError("terminated", {
        cause: socketError("other side closed", "UND_ERR_SOCKET"),
      }),
      name: "a stream the far side closed",
    },
    {
      error: new TypeError("fetch failed", {
        cause: Object.assign(
          new Error("connect ECONNREFUSED 127.0.0.1:11434"),
          { code: "ECONNREFUSED" },
        ),
      }),
      name: "a local provider that is not running",
    },
  ];

  it.each(transportCases)("retries after $name", ({ error }) => {
    expect(classifyProviderError(error)).toEqual({
      evidence: "transport",
      kind: "transient",
    });
  });

  // The check is the shape of the failure, not the class. A `TypeError` we
  // threw ourselves is a bug, and retrying it would only hide it.
  it("leaves a TypeError from our own code alone", () => {
    expect(
      classifyProviderError(
        new TypeError("Cannot read properties of undefined"),
      ),
    ).toEqual({ evidence: "none", kind: "unknown" });
  });
});

// The provider's catalog was read and the model was not on it, which a ChatGPT
// plan has been seen doing for a few seconds at a time. Any other lookup miss
// is ours to fix and stays unknown.
describe("classifyProviderError, on a model lookup that missed", () => {
  function gatewayError(type: string) {
    return Object.assign(new Error("Model openai/gpt-6.1-sol not found"), {
      type,
    });
  }

  it("retries a model the catalog left out, through the turn's wrapper", () => {
    expect(
      classifyProviderError(
        new Error("Failed to fetch AI SDK model", {
          cause: gatewayError("gateway-not-listed-error"),
        }),
      ),
    ).toEqual({ evidence: "structured", kind: "transient" });
  });

  it("leaves a missing provider config alone", () => {
    expect(
      classifyProviderError(
        new Error("Failed to fetch AI SDK model", {
          cause: gatewayError("gateway-not-found-error"),
        }),
      ),
    ).toEqual({ evidence: "none", kind: "unknown" });
  });
});
