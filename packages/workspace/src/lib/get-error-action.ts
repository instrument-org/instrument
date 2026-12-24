import {
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";

import { type SessionMessage } from "../schemas/session/message";
import { gatewayResponseBodySchema } from "./gateway-response-body";
import { platformCodeSchema } from "./platform-code";

type ErrorAction =
  | { error: Error; type: "error" }
  | { type: "continue" }
  | { type: "retry" }
  | { type: "stop" }
  | { type: "wait" };

/**
 * Our platform turning a request away because too many of the user's own
 * requests are running at once. It clears when one of them finishes, which can
 * take minutes rather than the seconds a retry's backoff allows for.
 */
function isOurConcurrencyLimit(message: SessionMessage.Assistant) {
  const error = message.metadata.error;
  if (
    error?.kind !== "api-call" ||
    !error.responseBody ||
    message.metadata.aiGatewayModel?.params.provider !==
      OUR_PROVIDER_CONFIG.type
  ) {
    return false;
  }
  const result = platformCodeSchema.safeParse(error.responseBody);
  return result.success && result.data.error.code === "concurrency-limit";
}

/**
 * Statuses a Claude account gives the API's own failures (throttling, overload,
 * a server error), which reach us only once Claude Code has spent its own
 * retries on them. A failure of Claude Code itself, such as the process
 * exiting, has none of these, and a retry starts a new process.
 */
const CLAUDE_CODE_RETRIED_STATUSES = new Set([429, 502, 529]);

function isAfterClaudeCodeRetries(message: SessionMessage.Assistant) {
  const error = message.metadata.error;
  return (
    error?.kind === "api-call" &&
    error.statusCode !== undefined &&
    CLAUDE_CODE_RETRIED_STATUSES.has(error.statusCode) &&
    message.metadata.aiGatewayModel?.params.provider ===
      CLAUDE_ACCOUNT_PROVIDER_CONFIG.type
  );
}

export function getErrorAction(message: SessionMessage.Assistant): ErrorAction {
  const error = message.metadata.error;
  if (!error) {
    return { type: "continue" };
  }

  if (isOurConcurrencyLimit(message)) {
    return { type: "wait" };
  }

  // Retrying cannot help until the user frees space. A reply that looped
  // would likely loop again on the same request; a task's chat recovers by
  // starting a fresh one.
  if (
    error.kind === "aborted" ||
    error.kind === "disk-full" ||
    error.kind === "repetition"
  ) {
    return { type: "stop" };
  }

  if (isAfterClaudeCodeRetries(message)) {
    return { type: "stop" };
  }

  // A refusal blamed on media its request newly carried: the next request
  // leaves that media out (`lib/refused-media.ts`), and a retry is how the
  // blame is put to the test. Ahead of the provider's "no retry", which
  // Anthropic and OpenAI send on these, because the next request differs.
  if (
    message.metadata.refusedMedia?.length ||
    message.metadata.refusedImageInput
  ) {
    return { type: "retry" };
  }

  // The provider refused the request for size. The next request is the one
  // that answers it, by rolling the window over (`lib/context-overflow.ts`).
  // Ahead of the provider's "no retry" for the same reason.
  if (
    "classification" in error &&
    error.classification === "context-overflow"
  ) {
    return { type: "retry" };
  }

  // The provider's own verdict on its response, which the OpenAI and
  // Anthropic SDKs put ahead of the status too. A "yes" waits below the
  // refusals no retry can change.
  if (error.kind === "api-call" && error.shouldRetry === false) {
    return { type: "stop" };
  }

  // Waiting is the whole fix for these two, and the machine already knows how
  // to wait. Checked ahead of `kind`, which says how the rejection reached us
  // rather than what it was: an upstream throttle reported inside a 200 stream
  // is recorded as `unknown` and would otherwise end the turn on first sight.
  const classification =
    "classification" in error ? error.classification : undefined;
  if (classification === "rate-limit" || classification === "transient") {
    return { type: "retry" };
  }

  // A refused credential or a spent plan allowance answers every retry the
  // same way; the user has to act before the next request can work.
  if (classification === "auth" || classification === "usage-limit") {
    return { type: "stop" };
  }

  if (error.kind === "api-call" && error.shouldRetry === true) {
    return { type: "retry" };
  }

  // Content the provider refused goes out byte for byte on a retry and is
  // refused again, and so does a request its content rules refused.
  // Stopping leaves the error on the message for the user.
  if (
    classification === "unsendable-content" ||
    classification === "content-policy"
  ) {
    return { type: "stop" };
  }

  if (error.kind === "unknown") {
    return { error: new Error(error.message), type: "error" };
  }

  if (error.kind === "no-such-tool" || error.kind === "invalid-tool-input") {
    return { type: "retry" };
  }

  if (error.kind === "api-call") {
    // Check for insufficient balance errors, e.g. DeepSeek does this
    if (error.responseBody) {
      const result = gatewayResponseBodySchema.safeParse(error.responseBody);
      if (
        result.success &&
        result.data.error?.message
          ?.toLowerCase()
          .includes("insufficient balance")
      ) {
        return { type: "stop" };
      }
    }

    // For our provider, check if the response explicitly says not retryable
    if (
      message.metadata.aiGatewayModel?.params.provider ===
      OUR_PROVIDER_CONFIG.type
    ) {
      if (!error.responseBody) {
        return { type: "retry" };
      }

      const result = gatewayResponseBodySchema.safeParse(error.responseBody);
      if (!result.success) {
        return { type: "retry" };
      }

      const isRetryable = result.data.error?.retryable;

      // Only stop if the response explicitly says not retryable
      if (isRetryable === false) {
        return { type: "stop" };
      }
      return { type: "retry" };
    }

    // Any other 4xx refused this request as it stands, and the same request
    // sent again is refused again. 408 and 409 are the two the SDK counts as
    // worth another try.
    if (
      error.statusCode !== undefined &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      error.statusCode !== 408 &&
      error.statusCode !== 409
    ) {
      return { type: "stop" };
    }

    // For other providers with API errors, default to retryable
    return { type: "retry" };
  }

  // Unknown error kind, stop to be safe
  return { type: "stop" };
}
