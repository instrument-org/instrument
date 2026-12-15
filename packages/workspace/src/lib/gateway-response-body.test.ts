import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";

import {
  isGatewayConnectFailure,
  isNonRetryableGatewayError,
} from "./gateway-response-body";

function apiCallError(body: unknown, statusCode = 429) {
  return new APICallError({
    message: "refused",
    requestBodyValues: {},
    responseBody: JSON.stringify(body),
    statusCode,
    url: "http://localhost/ai-gateway/providers/instrument/responses",
  });
}

const refusal = apiCallError({
  error: {
    code: "usage-limit-exceeded",
    message: "Usage limit reached.",
    retryable: false,
  },
});

describe("isNonRetryableGatewayError", () => {
  it.each([
    ["a refusal the gateway marks non-retryable", refusal, true],
    [
      "the same refusal after the SDK's retries ran out",
      new RetryError({
        errors: [refusal, refusal, refusal],
        message: "Failed after 3 attempts.",
        reason: "maxRetriesExceeded",
      }),
      true,
    ],
    [
      "a refusal the gateway says to retry",
      apiCallError({ error: { code: "concurrency-limit", retryable: true } }),
      false,
    ],
    ["a body that isn't the gateway's", apiCallError("<html>", 502), false],
    ["anything else", new Error("boom"), false],
  ])("%s", (_name, error, expected) => {
    expect(isNonRetryableGatewayError(error)).toBe(expected);
  });
});

describe("isGatewayConnectFailure", () => {
  const unreachable = new APICallError({
    message: "fetch failed",
    requestBodyValues: {},
    responseBody: JSON.stringify({
      error: { message: "fetch failed", type: "gateway_error" },
      type: "error",
    }),
    statusCode: 500,
    url: "http://localhost/ai-gateway/providers/local/chat/completions",
  });

  it.each([
    [
      "an unreachable provider after the SDK's retries ran out",
      new RetryError({
        errors: [unreachable, unreachable, unreachable],
        message: "Failed after 3 attempts.",
        reason: "maxRetriesExceeded",
      }),
      true,
    ],
    ["a provider that answered with an error", refusal, false],
  ])("%s", (_name, error, expected) => {
    expect(isGatewayConnectFailure(error)).toBe(expected);
  });
});
