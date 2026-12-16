import { type SessionMessage } from "../schemas/session/message";

/**
 * How much of a model's context window a session has spent, and whether that
 * is worth acting on.
 *
 * Every decision here is made against tokens the provider reported. The
 * provider counts the tokenizer we are actually billed by; an estimator
 * introduces a second source of truth that can only ever disagree with it, and
 * it would be disagreeing at the moment the answer matters most. The one
 * estimate is for what a request sends and the provider's count leaves out
 * (`unreportedReasoningTokens`), since no count says how much that is.
 */

/**
 * Tokens held back from the transcript for the model's own reply.
 *
 * A window that is full to the last token cannot be replied into, so the
 * budget treats the reserve as spent before the transcript gets any of it.
 */
const DEFAULT_CONTEXT_RESERVE_TOKENS = 32_000;

/** Fraction of the usable window at which the agent is told it is running out. */
const WARN_AT_FRACTION = 0.85;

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

export interface ContextBudget {
  /** Where `occupied` came from, and so how far it may be acted on. */
  occupancySource: ContextOccupancySource;
  /** Tokens the most recent request occupied. */
  occupied: number;
  /** Tokens still available before the reserve is spent. */
  remaining: number;
  status: ContextBudgetStatus;
  /** Window minus the reserve: what the transcript may actually use. */
  usable: number;
}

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
 * matches itself and keeps budgeting rather than switching it off every time
 * routing lands somewhere new.
 */
export interface ContextOccupancy {
  modelId: string;
  tokens: number;
}

type ContextBudgetStatus =
  /** Past the usable window. Nothing more fits without giving something up. */
  | "exhausted"
  /** Room to spare. */
  | "ok"
  /**
   * No context length for this model, so no judgment is possible. Callers must
   * do nothing at all rather than fall back to a default window: guessing low
   * would retire a session that had room left, which is worse than the
   * unbounded growth this feature exists to prevent.
   */
  | "unknown"
  /** Close enough to the limit that the agent should be told while it can act. */
  | "warn";

type ContextOccupancySource =
  /**
   * Reported by a different model than the one this budget is about, which is
   * what the first turn after a model switch has to work from. Enough to tell
   * the agent its room is running out; not enough to spend its history on.
   */
  | "carried-over"
  /** Reported by the model this budget is about. */
  | "measured"
  /** Nothing reported yet, so nothing has been spent. */
  | "none";

const UNKNOWN: ContextBudget = {
  occupancySource: "none",
  occupied: 0,
  remaining: 0,
  status: "unknown",
  usable: 0,
};

export function computeContextBudget({
  autoCompactTokenLimit,
  contextLength,
  modelId,
  occupancy,
  reserveTokens = DEFAULT_CONTEXT_RESERVE_TOKENS,
}: {
  /** The model's working limit below its window, when its provider names one. */
  autoCompactTokenLimit?: number;
  contextLength: number | undefined;
  /** The model this budget is about, which is the one about to be asked. */
  modelId: string;
  occupancy: ContextOccupancy | undefined;
  reserveTokens?: number;
}): ContextBudget {
  const usable = usableContextTokens(
    contextLength,
    reserveTokens,
    autoCompactTokenLimit,
  );
  if (usable === undefined) {
    return UNKNOWN;
  }

  const reported =
    occupancy !== undefined && Number.isFinite(occupancy.tokens)
      ? occupancy
      : undefined;

  // A session that has not had a reply yet has spent nothing, which is a real
  // answer rather than a missing one.
  const spent = reported === undefined ? 0 : Math.max(0, reported.tokens);

  return {
    occupancySource:
      reported === undefined
        ? "none"
        : reported.modelId === modelId
          ? "measured"
          : "carried-over",
    occupied: spent,
    remaining: Math.max(0, usable - spent),
    status:
      spent >= usable
        ? "exhausted"
        : spent >= usable * WARN_AT_FRACTION
          ? "warn"
          : "ok",
    usable,
  };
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
 * low, which is the safe direction: it can delay a warning by a turn but
 * cannot invent one.
 *
 * The newest count wins even when an older one came from the model now being
 * asked. The older number was measured before everything since it was added, so
 * preferring it would answer a question about the window with a description of
 * a smaller one. The newest count is at least about the history that exists;
 * `computeContextBudget` decides what may be done with it.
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
 * Bytes of an encrypted reasoning item that are envelope rather than
 * reasoning, and the bytes a token stands for: Codex CLI's figures for the
 * same estimate (`estimate_reasoning_length` and
 * `approx_tokens_from_byte_count`).
 */
const ENCRYPTED_REASONING_OVERHEAD_BYTES = 650;
const BYTES_PER_TOKEN = 4;

/**
 * Tokens of OpenAI's encrypted reasoning (`reasoningEncryptedContent`, which a
 * request with `store: false` sends back) that the next request sends and the
 * count `reportedBy` carries leaves out.
 *
 * The Responses API counts reasoning from the turn in progress, after the
 * newest user message, but leaves reasoning from earlier turns out of
 * `inputTokens`, though the request still sends every item. Codex CLI adds the
 * same estimate to the reported count for the same reason
 * (`get_non_last_reasoning_items_tokens`), so a long chat on a reasoning model
 * reaches its rollover instead of growing past it unseen.
 *
 * What counts is reasoning before the newest user message, less what the
 * reported count already took in: the reasoning after the user message its
 * own request answered and before its reply. A reply's own reasoning was
 * output to that request, never input, so it counts once a user message
 * follows it.
 *
 * Several parts naming one reasoning item go out as that one item, so an item
 * counts once. Message ids sort oldest first, as a request orders them.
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

  const encryptedLengths = new Map<string, number>();
  for (const message of sent) {
    if (
      message.role !== "assistant" ||
      message.id > turnStart ||
      (message.id > reportedTurnStart && message.id < reportedBy)
    ) {
      continue;
    }
    for (const part of message.parts) {
      const openai =
        part.type === "reasoning" ? part.providerMetadata?.openai : undefined;
      const encrypted = openai?.reasoningEncryptedContent;
      if (typeof encrypted === "string") {
        const itemId = openai?.itemId;
        encryptedLengths.set(
          typeof itemId === "string" ? itemId : part.metadata.id,
          encrypted.length,
        );
      }
    }
  }

  let tokens = 0;
  for (const length of encryptedLengths.values()) {
    const bytes = Math.max(
      0,
      Math.floor((length * 3) / 4) - ENCRYPTED_REASONING_OVERHEAD_BYTES,
    );
    tokens += Math.ceil(bytes / BYTES_PER_TOKEN);
  }
  return tokens;
}

/**
 * What the transcript may actually use of a model's window, or nothing at all
 * when there is no window to divide up. A working limit the model's provider
 * names (`autoCompactTokenLimit`) caps it, since that is where the provider's
 * own harness would compact.
 *
 * Separated from the budget because two decisions need it before there is a
 * budget to read it off: whether a rollover boundary drawn under an earlier
 * window still binds, and what window to record against a new one.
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
