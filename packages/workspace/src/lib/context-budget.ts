import { type SessionMessage } from "../schemas/session/message";

/**
 * How much of a model's context window a session has spent, and how much of it
 * a session may use.
 *
 * What a session has spent is the tokens the provider reported. The provider
 * counts the tokenizer we are actually billed by; an estimator
 * introduces a second source of truth that can only ever disagree with it, and
 * it would be disagreeing at the moment the answer matters most. The one
 * estimate is for what a request sends and the provider's count leaves out
 * (`unreportedReasoningTokens`), since no count says how much that is.
 */

/**
 * Tokens held back from the transcript for the model's own reply.
 *
 * A window that is full to the last token cannot be replied into, so the
 * reserve counts as spent before the transcript gets any of it.
 */
const DEFAULT_CONTEXT_RESERVE_TOKENS = 32_000;

/**
 * Most of a window the reserve may ever claim.
 *
 * The reserve is a flat token count because the reply it protects is one, but a
 * flat count is nonsense once the window is smaller than it: subtracting it
 * would leave nothing to measure and quietly turn the feature off. That is not
 * a hypothetical, it is what a shrunken development window looks like, so the
 * case that exists to make this testable would be the one case it refused to
 * measure.
 */
const MAX_RESERVE_FRACTION = 0.2;

/**
 * Tokens a session has spent, and the model that counted them.
 *
 * The model travels with the number because the number means nothing without
 * it. Windows differ between models and tokenizers differ between families, so
 * a count lifted from one turn and held against another model's window is
 * wrong twice over, and wrong by an amount nothing here can measure.
 *
 * The id recorded is the model that was asked for rather than the one the
 * provider served, because the window it is compared against is the asked-for
 * model's. A routing alias names itself on both sides of that comparison, so it
 * matches itself wherever routing lands.
 */
export interface ContextOccupancy {
  modelId: string;
  tokens: number;
}

/**
 * Tokens the last request put in front of the model.
 *
 * This is the newest assistant message's own reported input count, not a total
 * over the session. Every turn resends the transcript, so summing input tokens
 * across turns counts the same prefix once per turn and overstates occupancy by
 * roughly the turn count. `getUsageSummaryFromMessages` does sum that way, and
 * is right to: it answers what the session cost, which is a different question
 * from what is in the window now.
 *
 * `inputTokens` already includes tokens served from cache, so cache reads and
 * writes are not added on top.
 *
 * Assistant messages carrying no usage are skipped rather than treated as an
 * answer, so a turn that failed or is still streaming falls back to the last
 * one the provider actually counted. That number is a turn stale, and stale
 * low, which is the safe direction: it can delay a reset by a turn but cannot
 * cause one.
 *
 * The newest count wins even when an older one came from the model now being
 * asked. The older number was measured before everything since it was added, so
 * preferring it would answer a question about the window with a description of
 * a smaller one. The newest count is at least about the history that exists,
 * and the model named with it says whether it may be acted on.
 *
 * `sent` is what the next request sends of `messages`. The encrypted reasoning
 * in it that the provider leaves out of its count is added to the count
 * (`unreportedReasoningTokens`).
 */
export function contextOccupancyFromMessages(
  messages: readonly SessionMessage.WithParts[],
  sent: readonly SessionMessage.WithParts[] = messages,
): ContextOccupancy | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant") {
      continue;
    }

    const inputTokens = message.metadata.usage?.inputTokens;
    if (inputTokens !== undefined && Number.isFinite(inputTokens)) {
      return {
        modelId: message.metadata.modelId,
        tokens: inputTokens + unreportedReasoningTokens(sent, message.id),
      };
    }
  }

  return undefined;
}

/**
 * Tokens of OpenAI's encrypted reasoning (`reasoningEncryptedContent`, which a
 * request with `store: false` sends back) that the next request sends and the
 * count `reportedBy` carries leaves out.
 *
 * The Responses API counts reasoning from the turn in progress, after the
 * newest user message, but leaves reasoning from earlier turns out of
 * `inputTokens`, though the request still sends every item and models from
 * GPT-5.6 on read it by default (`all_turns`).
 *
 * Each reply that sends such reasoning counts the reasoning tokens its own
 * request reported. The encrypted item's size says nothing about them: most of
 * it is envelope, and across recorded replies it ran a median 27 times the
 * reported reasoning when read as Codex CLI reads it (`len * 3/4 - 650` bytes,
 * 4 bytes a token).
 *
 * What counts is reasoning before the newest user message, less what the
 * reported count already took in: the reasoning after the user message its
 * own request answered and before its reply. A reply's own reasoning was
 * output to that request, never input, so it counts once a user message
 * follows it. Message ids sort oldest first, as a request orders them.
 */
export function unreportedReasoningTokens(
  sent: readonly SessionMessage.WithParts[],
  reportedBy: SessionMessage.WithParts["id"],
): number {
  const newestUserBefore = (before?: string) =>
    sent.reduce<string | undefined>(
      (newest, message) =>
        message.role === "user" &&
        (before === undefined || message.id < before) &&
        (newest === undefined || message.id > newest)
          ? message.id
          : newest,
      undefined,
    );
  const turnStart = newestUserBefore();
  if (turnStart === undefined) {
    return 0;
  }
  const reportedTurnStart = newestUserBefore(reportedBy) ?? "";

  let tokens = 0;
  for (const message of sent) {
    if (
      message.role !== "assistant" ||
      message.id > turnStart ||
      (message.id > reportedTurnStart && message.id < reportedBy)
    ) {
      continue;
    }
    const reasoningTokens =
      message.metadata.usage?.outputTokenDetails.reasoningTokens;
    if (
      reasoningTokens !== undefined &&
      Number.isFinite(reasoningTokens) &&
      message.parts.some(
        (part) =>
          part.type === "reasoning" &&
          typeof part.providerMetadata?.openai?.reasoningEncryptedContent ===
            "string",
      )
    ) {
      tokens += reasoningTokens;
    }
  }
  return tokens;
}

/**
 * What the transcript may actually use of a model's window, or nothing at all
 * when there is no window to divide up. A working limit the model's provider
 * names (`autoCompactTokenLimit`) caps it, since that is where the provider's
 * own harness would compact.
 *
 * Undefined rather than a default window: guessing low would retire a session
 * that had room left, which is worse than the unbounded growth a limit exists
 * to prevent.
 */
export function usableContextTokens(
  contextLength: number | undefined,
  reserveTokens: number = DEFAULT_CONTEXT_RESERVE_TOKENS,
  autoCompactTokenLimit?: number,
): number | undefined {
  if (contextLength === undefined || !Number.isFinite(contextLength)) {
    return undefined;
  }

  const reserve = Math.min(
    reserveTokens,
    Math.floor(contextLength * MAX_RESERVE_FRACTION),
  );
  const usable = Math.max(0, Math.floor(contextLength - reserve));

  // Zero is only reachable for a window of zero or less, which is not a window.
  if (usable === 0) {
    return undefined;
  }
  return autoCompactTokenLimit === undefined
    ? usable
    : Math.min(usable, autoCompactTokenLimit);
}
