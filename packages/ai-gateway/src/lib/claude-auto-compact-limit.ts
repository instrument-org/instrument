import { type AIGatewayModel } from "../schemas/model";

/**
 * Claude Code's `auto` auto-compact window on Claude models with a 1M window:
 * the working size Anthropic tunes for cost and quality, well under what the
 * API accepts. Neither the API nor Claude Code reports it (Claude Code's
 * context usage leaves it out while its own compaction is off, as ours keeps
 * it), so it is written here from Claude Code's documentation:
 * https://code.claude.com/docs/en/model-config#compaction-near-400k-on-a-1m-model
 */
const CLAUDE_AUTO_COMPACT_WINDOW = 400_000;

/** What Claude Code leaves free below that window, so it compacts near 367K. */
const CLAUDE_AUTO_COMPACT_BUFFER = 33_000;

/**
 * The model with Claude Code's compaction point as its working limit, when it
 * is a Claude model whose window is larger than Claude Code's and its provider
 * named no limit of its own. Any provider serving Claude gets it: a Claude
 * account, an Anthropic key, OpenRouter, and our gateway's Claude models,
 * which carry Anthropic as their maker. A window not yet known gets it too,
 * though the budget reads it only once a window is known
 * (`usableContextTokens`), and then holds a conversation to the smaller.
 */
export function withClaudeAutoCompactLimit(
  model: AIGatewayModel.Type,
): AIGatewayModel.Type {
  const claude =
    model.canonicalId.startsWith("claude-") || model.maker === "anthropic";
  if (
    !claude ||
    model.autoCompactTokenLimit !== undefined ||
    (model.contextLength !== undefined &&
      model.contextLength <= CLAUDE_AUTO_COMPACT_WINDOW)
  ) {
    return model;
  }
  return {
    ...model,
    autoCompactTokenLimit:
      CLAUDE_AUTO_COMPACT_WINDOW - CLAUDE_AUTO_COMPACT_BUFFER,
  };
}
