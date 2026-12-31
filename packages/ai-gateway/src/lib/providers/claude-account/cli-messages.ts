import { APICallError } from "@ai-sdk/provider";
import {
  STREAM_ENDED_EARLY_CODE,
  STREAM_ENDED_EARLY_MESSAGE,
} from "@instrument-org/shared";
import {
  type SDKAssistantMessageError,
  type SDKMessage,
  type SDKRateLimitInfo,
  type SDKResultMessage,
} from "@anthropic-ai/claude-agent-sdk";

import {
  isUsageLimitText,
  usageLimitOf,
  usageLimitTextResetsAt,
} from "./usage-limit-text";

/** What reading Claude Code's output takes from the process it comes from. */
export interface MessageSource {
  readonly messages: AsyncIterator<SDKMessage, void>;
  /** The plan's usage as the CLI last reported it, which it does not repeat every turn. */
  rateLimit: SDKRateLimitInfo | undefined;
  readonly stderr: string;
}

/**
 * Claude Code's next message, past the ones every reader handles alike: a
 * report of the plan's usage is kept on the source, and the process exiting
 * or a turn ending in failure throws.
 */
export async function nextMessage(source: MessageSource): Promise<SDKMessage> {
  while (true) {
    const next = await source.messages.next();
    if (next.done) {
      throw planError("unknown", `Claude Code exited.\n${source.stderr}`);
    }
    const message = next.value;
    if (message.type === "rate_limit_event") {
      source.rateLimit = message.rate_limit_info;
      continue;
    }
    if (
      message.type === "result" &&
      (message.subtype !== "success" || message.is_error)
    ) {
      throw planError(
        resultFailureKind(message),
        message.subtype === "success"
          ? message.result
          : message.errors.join("\n") || message.subtype,
        source.rateLimit,
        apiErrorOf(message),
      );
    }
    return message;
  }
}

/**
 * The API's own name for a failure, which Claude Code puts on the assistant
 * message and the result it reports one with (`usage_limit_reached`), though
 * its types do not declare it.
 */
export function apiErrorOf(message: object) {
  return "api_error" in message && typeof message.api_error === "string"
    ? message.api_error
    : undefined;
}

/**
 * Why a turn Claude Code ended in failure stopped, from what its result says:
 * its own reason for ending, then the status the API last answered with. A
 * result can be the only word of a failure, with no assistant message
 * carrying an error before it.
 */
function resultFailureKind(message: SDKResultMessage): PlanErrorKind {
  const status =
    message.subtype === "success" ? message.api_error_status : undefined;
  switch (message.terminal_reason) {
    case "prompt_too_long":
    case "rapid_refill_breaker": {
      return "prompt_too_long";
    }
    // Also the window filling up, unless the API was throttling it.
    case "blocking_limit": {
      return status === 429 ? "rate_limit" : "prompt_too_long";
    }
    case "image_error": {
      return "image_error";
    }
    // Claude Code tried and gave up on its own; the same request ends the
    // same way.
    case "budget_exhausted":
    case "malformed_tool_use_exhausted":
    case "structured_output_retry_exhausted":
    case "tool_deferred_unavailable": {
      return "invalid_request";
    }
    case undefined:
    case "aborted_streaming":
    case "aborted_tools":
    case "api_error":
    case "background_requested":
    case "completed":
    case "conversation_ended":
    case "five_hour_line_reached":
    case "hook_stopped":
    case "max_turns":
    case "model_error":
    case "stop_hook_prevented":
    case "tool_deferred":
    case "turn_setup_failed":
    default: {
      break;
    }
  }
  if (status === undefined || status === null) {
    return "unknown";
  }
  if (status === 429) {
    return "rate_limit";
  }
  if (status === 529) {
    return "overloaded";
  }
  if (status === 401 || status === 403) {
    return "authentication_failed";
  }
  if (status >= 500) {
    return "server_error";
  }
  return status >= 400 ? "invalid_request" : "unknown";
}

/**
 * Reads the CLI's output while it takes the tool results it waited on and
 * ends its turn there without a reply, as a session ending its turn after
 * tools has it do. A reply would answer the results without the message
 * meant to come with them, so the step fails instead, and the session it
 * closes starts over next time.
 */
export async function endTurnOnResults(source: MessageSource) {
  while (true) {
    const message = await nextMessage(source);
    if (message.type === "assistant" || message.type === "stream_event") {
      throw new Error(
        "Claude Code went on to the model with the tool results before the message that came after them.",
      );
    }
    if (message.type === "result") {
      return;
    }
  }
}

/** The text of an assistant message Claude Code reports a failure with. */
export function assistantErrorText(message: {
  message: { content: unknown[] };
}) {
  return message.message.content
    .flatMap((block) =>
      typeof block === "object" &&
      block !== null &&
      "text" in block &&
      typeof block.text === "string"
        ? [block.text]
        : [],
    )
    .join("\n");
}

/**
 * What a Claude Code failure was: an assistant message's own error, or one of
 * the reasons a result gives for a turn that ended, which an assistant
 * message has no name for.
 */
type PlanErrorKind =
  | SDKAssistantMessageError
  | "image_error"
  | "prompt_too_long"
  | "unknown";

/**
 * A reply whose connection to the API dropped partway. It carries no status:
 * the workspace takes one of the API's own from this provider as a failure
 * Claude Code has spent its retries on, and ends the turn there.
 */
export function connectionDropped() {
  return new APICallError({
    isRetryable: true,
    message: STREAM_ENDED_EARLY_MESSAGE,
    requestBodyValues: {},
    responseBody: JSON.stringify({
      error: {
        code: STREAM_ENDED_EARLY_CODE,
        message: STREAM_ENDED_EARLY_MESSAGE,
      },
    }),
    url: "claude-account://",
  });
}

/** Claude Code's words for a refusal for want of usage credits. */
const NEEDS_CREDITS_TEXT =
  // oxlint-disable-next-line studio/no-word-matching -- Claude Code's own failure text; the rate-limit info's `errorCode` is read first, and a billing_error from an older CLI carries only these words
  /out of (?:extra )?usage credits|requires usage credits/i;

/**
 * A failure in the shape our error classification reads: a status and an
 * Anthropic `error.type`, plus our own codes for a spent plan allowance, which
 * waiting a moment does not fix, for usage credits the account needs and
 * does not have, and for a prompt too long or an image the
 * API would not take, which Claude Code names only in its result.
 */
export function planError(
  kind: PlanErrorKind,
  message: string,
  rateLimit?: SDKRateLimitInfo,
  apiError?: string,
) {
  // A spent plan, said by the usage report, or by the failure itself where
  // Claude Code sent no report saying so or sent it late
  // (anthropics/claude-code#103820, #103253).
  const isRejected = rateLimit?.status === "rejected";
  const isUsageLimit =
    apiError === "usage_limit_reached" ||
    (kind === "rate_limit" && isRejected) ||
    ((kind === "rate_limit" || kind === "unknown") &&
      isUsageLimitText(message));
  // A refusal extra usage could have taken, had the account credits for it:
  // the plan is spent and its credits too, or the model asked for needs them.
  const needsCredits =
    (isUsageLimit || kind === "rate_limit" || kind === "billing_error") &&
    (rateLimit?.errorCode === "credits_required" ||
      (isRejected && rateLimit.overageDisabledReason === "out_of_credits") ||
      NEEDS_CREDITS_TEXT.test(message));
  // The failure's own words name the window that ran out and when it resets;
  // a report can be one turn old.
  const resetsAt =
    usageLimitTextResetsAt(message, new Date()) ??
    (isRejected ? rateLimit.resetsAt : undefined);
  const limit = usageLimitOf(
    message,
    isRejected ? rateLimit.rateLimitType : undefined,
  );
  const [statusCode, type, isRetryable] = ((): [number, string, boolean] => {
    if (needsCredits) {
      return [402, "claude_account_credits_required", false];
    }
    if (isUsageLimit) {
      return [429, "claude_account_usage_limit_exceeded", false];
    }
    switch (kind) {
      case "authentication_failed":
      case "oauth_org_not_allowed":
      case "account_on_hold":
      case "verification_required":
      case "billing_error":
      case "cloud_credential_error": {
        return [401, "authentication_error", false];
      }
      case "rate_limit": {
        return [429, "rate_limit_error", true];
      }
      case "overloaded": {
        return [529, "overloaded_error", true];
      }
      case "server_error": {
        return [502, "api_error", true];
      }
      case "invalid_request":
      case "model_not_found": {
        return [400, "invalid_request_error", false];
      }
      case "prompt_too_long": {
        return [400, "claude_account_prompt_too_long", false];
      }
      case "image_error": {
        return [400, "claude_account_image_error", false];
      }
      case "max_output_tokens":
      case "unknown":
      default: {
        return [500, "api_error", false];
      }
    }
  })();
  return new APICallError({
    isRetryable,
    message: message || kind,
    requestBodyValues: {},
    // A spent plan carries when it comes back (seconds since the epoch), so
    // the caller can say until when. A refusal for credits carries it too
    // when the plan is also spent. `limit` is which of the plan's limits it
    // was, since one can be a single model's.
    responseBody: JSON.stringify({
      error: {
        message,
        type,
        ...((type === "claude_account_usage_limit_exceeded" ||
          type === "claude_account_credits_required") && {
          ...(limit !== undefined && { limit }),
          ...(typeof resetsAt === "number" && { resets_at: resetsAt }),
        }),
      },
    }),
    statusCode,
    url: "claude-account://",
  });
}
