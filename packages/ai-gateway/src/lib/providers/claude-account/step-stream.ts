import {
  type LanguageModelV4FinishReason,
  type LanguageModelV4StreamPart,
  type LanguageModelV4Usage,
} from "@ai-sdk/provider";
import { type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";

import {
  apiErrorOf,
  assistantErrorText,
  connectionDropped,
  nextMessage,
  planError,
} from "./cli-messages";
import { type ClaudeCodeSession, TOOL_PREFIX } from "./session";
import {
  CLAUDE_WEB_SEARCH_TOOL_NAME,
  toolResultsOf,
  webSearchOf,
} from "./web-search";

export const CLAUDE_ACCOUNT_PROVIDER_ID = "claude-account";

/** What one step reads from and leaves on the process it runs in. */
export type StepSession = Pick<
  ClaudeCodeSession,
  | "awaitingToolCallIds"
  | "builtInTools"
  | "contextWindow"
  | "fastMode"
  | "forkPoint"
  | "leaf"
  | "messages"
  | "rateLimit"
  | "stderr"
  | "toolNames"
>;

/** Read the CLI's output for one step, ending where it calls our tools or its turn ends. */
export async function pumpStep(
  session: StepSession,
  controller: ReadableStreamDefaultController<LanguageModelV4StreamPart>,
) {
  const blocks = new Map<
    number,
    {
      id: string;
      /** A tool call's input so far, or a thinking block's text. */
      input: string;
      kind: "reasoning" | "search" | "text" | "tool";
      /** A redacted thinking block's opaque data. */
      redactedData?: string;
      /** A thinking block's signature, which lets it go back to Claude. */
      signature?: string;
      toolName: string;
    }
  >();
  const toolCallIds: string[] = [];
  // Searches shown as running, by call id, with their input once typed.
  const searches = new Map<string, string>();
  // Whether this API message has started a call to one of our tools.
  let calledOurs = false;
  // The step has called our tools and is held until its searches report.
  let finishOnSearches = false;
  let messageId: string = randomUUID();
  let messageModel: string | undefined;
  let stopReason: string | null = null;
  // Counted per API message, from its start and its closing delta. One step
  // can span several (a built-in search answers its results in another).
  let stepUsage: AnthropicUsage = {};
  let messageUsage: AnthropicUsage = {};
  // Until the reply starts, each user-side entry Claude Code reports (a tool
  // result we answered, a message we sent) is the step's input so far.
  let replying = false;
  // Fast was turned down for this step, which its result still reports as on.
  let fastRefused = false;

  const finish = (
    finishReason: LanguageModelV4FinishReason,
    result?: Extract<SDKMessage, { type: "result" }>,
  ) => {
    const { rateLimit } = session;
    controller.enqueue({
      finishReason,
      providerMetadata:
        rateLimit || result
          ? {
              [CLAUDE_ACCOUNT_PROVIDER_ID]: {
                // The plan's usage, for a surface that shows it later.
                ...(rateLimit && {
                  rateLimit: {
                    isUsingOverage: rateLimit.isUsingOverage ?? null,
                    rateLimitType: rateLimit.rateLimitType ?? null,
                    resetsAt: rateLimit.resetsAt ?? null,
                    status: rateLimit.status,
                    utilization: rateLimit.utilization ?? null,
                  },
                }),
                // The turn as Claude Code timed and priced it, which tells
                // its own overhead from the API's: an estimate, cumulative
                // over a process's turns.
                ...(result && {
                  turn: {
                    costUsd: result.total_cost_usd,
                    durationApiMs: result.duration_api_ms,
                    durationMs: result.duration_ms,
                    timeToRequestMs:
                      "time_to_request_ms" in result
                        ? (result.time_to_request_ms ?? null)
                        : null,
                    ttftMs:
                      "ttft_ms" in result ? (result.ttft_ms ?? null) : null,
                  },
                }),
              },
            }
          : undefined,
      type: "finish",
      usage: usageOf(stepUsage),
    });
  };

  while (true) {
    const message = await nextMessage(session);
    switch (message.type) {
      case "assistant": {
        replying = true;
        // One entry per content block; a subagent's go elsewhere.
        if (message.parent_tool_use_id === null) {
          session.leaf = message.uuid;
        }
        if (message.error && message.error !== "max_output_tokens") {
          throw planError(
            message.error,
            assistantErrorText(message),
            session.rateLimit,
            apiErrorOf(message),
          );
        }
        break;
      }
      case "user": {
        // A replayed entry is Claude Code's record of a command of its own,
        // such as a switch of model, which comes before the message we sent.
        const isReplay = "isReplay" in message && message.isReplay;
        if (!replying && !isReplay && message.uuid) {
          session.forkPoint = message.uuid;
        }
        // A search Claude Code ran itself, its call and result reported
        // together once the result is in, ending the running search shown
        // since its start. One called after a call of ours reports in the
        // step after the one that called it, and is shown only then.
        const search = webSearchOf(message);
        if (search) {
          // A message naming no call answers the search shown longest.
          const id = search.id ?? searches.keys().next().value ?? randomUUID();
          if (searches.delete(id)) {
            controller.enqueue({ id, type: "tool-input-end" });
          }
          controller.enqueue({
            dynamic: true,
            input: JSON.stringify({ query: search.result.query }),
            providerExecuted: true,
            toolCallId: id,
            toolName: CLAUDE_WEB_SEARCH_TOOL_NAME,
            type: "tool-call",
          });
          controller.enqueue({
            dynamic: true,
            result: search.result,
            toolCallId: id,
            toolName: CLAUDE_WEB_SEARCH_TOOL_NAME,
            type: "tool-result",
          });
        } else {
          // A search shown as running that came back as anything else, such
          // as an error, ends as a failed call.
          for (const answer of toolResultsOf(message)) {
            const input = searches.get(answer.id);
            if (input === undefined) {
              continue;
            }
            searches.delete(answer.id);
            controller.enqueue({ id: answer.id, type: "tool-input-end" });
            controller.enqueue({
              dynamic: true,
              input: input || "{}",
              providerExecuted: true,
              toolCallId: answer.id,
              toolName: CLAUDE_WEB_SEARCH_TOOL_NAME,
              type: "tool-call",
            });
            controller.enqueue({
              dynamic: true,
              isError: true,
              result: answer.text,
              toolCallId: answer.id,
              toolName: CLAUDE_WEB_SEARCH_TOOL_NAME,
              type: "tool-result",
            });
          }
        }
        if (finishOnSearches && searches.size === 0) {
          finish({ raw: stopReason ?? undefined, unified: "tool-calls" });
          return;
        }
        break;
      }
      case "result": {
        session.contextWindow = contextWindowOf(message, messageModel);
        if (!fastRefused) {
          session.fastMode = message.fast_mode_state && {
            disabledReason: message.fast_mode_disabled_reason,
            state: message.fast_mode_state,
          };
        }
        finish(finishReasonOf(stopReason), message);
        return;
      }
      case "stream_event": {
        replying = true;
        // Output from a subagent the CLI ran itself, which ours never ask for.
        if (message.parent_tool_use_id !== null) {
          break;
        }
        const event = message.event;
        switch (event.type) {
          case "message_start": {
            messageId = event.message.id;
            calledOurs = false;
            stopReason = null;
            messageModel = event.message.model;
            messageUsage = event.message.usage;
            controller.enqueue({
              id: messageId,
              modelId: event.message.model,
              type: "response-metadata",
            });
            break;
          }
          case "content_block_start": {
            const block = event.content_block;
            const id = `${messageId}-${event.index}`;
            if (block.type === "text") {
              blocks.set(event.index, {
                id,
                input: "",
                kind: "text",
                toolName: "",
              });
              controller.enqueue({ id, type: "text-start" });
            } else if (block.type === "thinking") {
              // The CLI streams a thinking block whose text it leaves out,
              // which makes a part only when it is signed.
              blocks.set(event.index, {
                id,
                input: "",
                kind: "reasoning",
                toolName: "",
              });
            } else if (block.type === "redacted_thinking") {
              blocks.set(event.index, {
                id,
                input: "",
                kind: "reasoning",
                redactedData: block.data,
                toolName: "",
              });
            } else if (
              block.type === "tool_use" &&
              block.name === CLAUDE_WEB_SEARCH_TOOL_NAME &&
              session.builtInTools.has(block.name) &&
              !calledOurs
            ) {
              // A search Claude Code runs itself, shown as running from its
              // start. Claude Code runs it before any of our tools the
              // message calls after it, or beside those that start together,
              // and the step is held for it. One after a call of ours may
              // report only once our loop has run that call, so it is shown
              // once it reports.
              blocks.set(event.index, {
                id: block.id,
                input: "",
                kind: "search",
                toolName: CLAUDE_WEB_SEARCH_TOOL_NAME,
              });
              searches.set(block.id, "");
              controller.enqueue({
                dynamic: true,
                id: block.id,
                providerExecuted: true,
                toolName: CLAUDE_WEB_SEARCH_TOOL_NAME,
                type: "tool-input-start",
              });
            } else if (
              block.type === "tool_use" &&
              session.builtInTools.has(block.name)
            ) {
              // Claude Code runs this one itself and carries on; the step
              // goes on past it, and its results arrive as sources.
              break;
            } else if (block.type === "tool_use") {
              // Our prompts name a tool as we do (`bash`), and the CLI lists it
              // under its MCP prefix, so a call can come either way; the
              // session aliases the bare name to the same tool.
              const toolName = block.name.startsWith(TOOL_PREFIX)
                ? block.name.slice(TOOL_PREFIX.length)
                : block.name;
              // A name that is none of our tools, such as `web_search` on an
              // account that searches with WebSearch, Claude Code answers
              // itself as no such tool and goes on to the model, so the step
              // goes on past it as past a built-in.
              if (!session.toolNames.has(toolName)) {
                break;
              }
              calledOurs = true;
              blocks.set(event.index, {
                id: block.id,
                input: "",
                kind: "tool",
                toolName,
              });
              controller.enqueue({
                id: block.id,
                toolName,
                type: "tool-input-start",
              });
            }
            break;
          }
          case "content_block_delta": {
            const block = blocks.get(event.index);
            if (!block) {
              break;
            }
            const delta = event.delta;
            if (delta.type === "text_delta") {
              controller.enqueue({
                delta: delta.text,
                id: block.id,
                type: "text-delta",
              });
            } else if (delta.type === "thinking_delta" && delta.thinking) {
              // Held to the block's end: only its signature, which comes
              // last, says whether it is reasoning or words for the user.
              block.input += delta.thinking;
            } else if (delta.type === "signature_delta") {
              block.signature = (block.signature ?? "") + delta.signature;
            } else if (delta.type === "input_json_delta") {
              block.input += delta.partial_json;
              if (block.kind === "search") {
                // Its query is told whole with its result.
                break;
              }
              controller.enqueue({
                delta: delta.partial_json,
                id: block.id,
                type: "tool-input-delta",
              });
            }
            break;
          }
          case "content_block_stop": {
            const block = blocks.get(event.index);
            if (!block) {
              break;
            }
            blocks.delete(event.index);
            if (block.kind === "search") {
              if (searches.has(block.id)) {
                searches.set(block.id, block.input);
              }
            } else if (block.kind === "text") {
              controller.enqueue({ id: block.id, type: "text-end" });
            } else if (block.kind === "reasoning") {
              // Kept with the part, so a replay can hand Claude its own
              // thinking block back: a signed block from this model, or a
              // redacted one.
              const signed =
                block.signature !== undefined ||
                block.redactedData !== undefined;
              const providerMetadata = signed
                ? {
                    [CLAUDE_ACCOUNT_PROVIDER_ID]: {
                      ...(messageModel && { model: messageModel }),
                      ...(block.redactedData !== undefined && {
                        redactedData: block.redactedData,
                      }),
                      ...(block.signature !== undefined && {
                        signature: block.signature,
                      }),
                    },
                  }
                : undefined;
              if (
                block.input &&
                block.signature !== undefined &&
                isNarration(block.signature)
              ) {
                // Words for the user that the model wrote as a thinking
                // block, which Claude Code shows as the agent's own.
                controller.enqueue({ id: block.id, type: "text-start" });
                controller.enqueue({
                  delta: block.input,
                  id: block.id,
                  type: "text-delta",
                });
                controller.enqueue({
                  id: block.id,
                  providerMetadata,
                  type: "text-end",
                });
              } else if (block.input || signed) {
                controller.enqueue({ id: block.id, type: "reasoning-start" });
                if (block.input) {
                  controller.enqueue({
                    delta: block.input,
                    id: block.id,
                    type: "reasoning-delta",
                  });
                }
                controller.enqueue({
                  id: block.id,
                  providerMetadata,
                  type: "reasoning-end",
                });
              }
            } else {
              controller.enqueue({ id: block.id, type: "tool-input-end" });
              controller.enqueue({
                input: block.input || "{}",
                toolCallId: block.id,
                toolName: block.toolName,
                type: "tool-call",
              });
              toolCallIds.push(block.id);
            }
            break;
          }
          case "message_delta": {
            stopReason = event.delta.stop_reason;
            messageUsage = mergeUsage(messageUsage, event.usage);
            break;
          }
          case "message_stop": {
            if (stopReason === null) {
              // Claude Code closes a message whose connection dropped with a
              // stop of its own and no reason, then asks again under a new
              // message. The retry is ours, so what came of this one does not
              // stay above its answer.
              throw connectionDropped();
            }
            stepUsage = addMessageUsage(stepUsage, messageUsage);
            messageUsage = {};
            if (stopReason === "tool_use" && toolCallIds.length > 0) {
              session.awaitingToolCallIds = toolCallIds;
              if (searches.size > 0) {
                // Our calls go out once the searches before them report,
                // which they do without waiting on ours.
                finishOnSearches = true;
                break;
              }
              finish({ raw: stopReason, unified: "tool-calls" });
              return;
            }
            break;
          }
        }
        break;
      }
      case "system": {
        if (
          message.subtype === "notification" &&
          message.key === FAST_REFUSED_KEY
        ) {
          fastRefused = true;
          session.fastMode = {
            // Credits off and credits spent both come as this.
            disabledReason: "unknown",
            state: "off",
          };
        }
        break;
      }
      case "auth_status":
      case "conversation_reset":
      case "prompt_suggestion":
      case "rate_limit_event":
      case "tool_progress":
      case "tool_use_summary":
      default: {
        break;
      }
    }
  }
}

/** Claude Code's notice that the API turned Fast down for want of usage credits. */
const FAST_REFUSED_KEY = "fast-mode-overage-rejected";

function finishReasonOf(
  stopReason: string | null,
): LanguageModelV4FinishReason {
  switch (stopReason) {
    case "end_turn":
    case "stop_sequence": {
      return { raw: stopReason, unified: "stop" };
    }
    case "max_tokens": {
      return { raw: stopReason, unified: "length" };
    }
    case "refusal": {
      return { raw: stopReason, unified: "content-filter" };
    }
    case null:
    default: {
      return { raw: stopReason ?? undefined, unified: "other" };
    }
  }
}

interface AnthropicUsage {
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
}

const USAGE_FIELDS = [
  "cache_creation_input_tokens",
  "cache_read_input_tokens",
  "input_tokens",
  "output_tokens",
] as const;

/** A message's usage as its closing delta reports it, keeping what the delta leaves out. */
function mergeUsage(
  start: AnthropicUsage,
  delta: AnthropicUsage,
): AnthropicUsage {
  const merged = { ...start };
  for (const field of USAGE_FIELDS) {
    merged[field] = delta[field] ?? start[field];
  }
  return merged;
}

/**
 * A step's usage once another of its API messages has finished. Each message
 * sends the whole conversation so far, so the step's input is the last one's,
 * which already holds every earlier one's: summing them would count the
 * history once per message. Output is new in each, so it adds up.
 */
function addMessageUsage(
  step: AnthropicUsage,
  message: AnthropicUsage,
): AnthropicUsage {
  return {
    cache_creation_input_tokens: message.cache_creation_input_tokens,
    cache_read_input_tokens: message.cache_read_input_tokens,
    input_tokens: message.input_tokens,
    output_tokens: (step.output_tokens ?? 0) + (message.output_tokens ?? 0),
  };
}

/**
 * The context window Claude Code ran the step's model in, from the per-model
 * totals its turn's result carries, keyed by the model each served. Absent
 * from a result that names no such model, as a turn that failed before the
 * model answered.
 */
function contextWindowOf(
  result: Extract<SDKMessage, { type: "result" }>,
  model: string | undefined,
) {
  if (model === undefined) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- typed as always there, but a recorded result or an older CLI's has none
  const totals: Partial<typeof result.modelUsage> = result.modelUsage ?? {};
  const usage =
    totals[model] ??
    Object.values(totals).find((entry) => entry?.canonicalModel === model);
  return usage !== undefined && usage.contextWindow > 0
    ? usage.contextWindow
    : undefined;
}

function usageOf(usage: AnthropicUsage): LanguageModelV4Usage {
  const noCache = usage.input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: {
      cacheRead,
      cacheWrite,
      noCache,
      total: noCache + cacheRead + cacheWrite,
    },
    outputTokens: {
      reasoning: undefined,
      text: undefined,
      total: usage.output_tokens ?? undefined,
    },
  };
}

export function emptyUsage(): LanguageModelV4Usage {
  return usageOf({});
}

/**
 * Whether a thinking block is narration: words for the user, which Claude
 * Code shows with the agent's text. Only the signature says so, in the kind
 * near the start of the protobuf it encodes (`thinking` or `narration`).
 */
function isNarration(signature: string) {
  return Buffer.from(signature, "base64")
    .subarray(0, 64)
    .includes(NARRATION_KIND);
}

/** The kind as the signature spells it, after its length. */
const NARRATION_KIND = Buffer.from("\tnarration");
