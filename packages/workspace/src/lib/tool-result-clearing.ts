import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { servedPriceStep } from "@instrument-org/ai-gateway/model-details";
import { type ModelMessage } from "ai";
import fs from "node:fs/promises";
import path from "node:path";

import { CHAT_FOLDER_NAMES, FOLDER_VARIABLES } from "../constants";
import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { ChatWrites } from "./chat-writes";
import {
  unreportedReasoningTokens,
  usableContextTokens,
} from "./context-budget";
import { effectiveContextLength } from "./effective-context-length";
import { isToolPart } from "./is-tool-part";
import { TRUNCATE_HEAD_BYTES, truncateMiddle } from "./truncate-buffer";
import { ownWorkFolder, workDir } from "./work-dir";
import { report } from "./reporter";

/**
 * Old tool results sent as placeholders, once a request comes near its step:
 * the prompt size a model is billed at a higher rate past
 * (`higherPriceFromPromptTokens`), or the usable context window, whichever is
 * smaller. Near the window, clearing is what keeps a long task from rolling
 * over, which drops everything before the boundary.
 *
 * Once a request would come near the step, the oldest results are cleared
 * in one batch, enough to bring it to well under half of it, and the point
 * they were cleared up to is recorded on the newest message as a
 * `data-toolResultsCleared` part. Every request after reads the newest such
 * part and sends the same placeholders, so the history is append-only, and
 * the provider's cache holds, between one clearing and the next: each
 * clearing costs one rebuilt prefix rather than one per step. An Anthropic
 * model reads from cache only up to a mark an earlier request carried, so one
 * is kept where the window's first clearing ends (`addCacheControlToMessages`).
 * A Claude account has no such mark, and there a later clearing usually sends
 * everything after the system prompt and tools again.
 *
 * What is cleared is what a tool returned, and, only where that alone would
 * not free enough, the long text a call was given (a file's contents for
 * `write_file`, a script in a command): each call's name and short arguments,
 * everything the model said or reasoned, and everything the user said are sent
 * whole, so the model still knows what it did and why. A placeholder names the
 * tool and the file its output was saved to when it was cleared. Results that
 * carry instructions (a loaded skill, a guide handed over with a command's
 * output) are never cleared, since the commands that hand them over read the
 * history to decide whether the model already has them.
 *
 * Applied as a view over stored messages, like the rollover: nothing on disk
 * changes, and the transcript shows every result.
 */

/** Fraction of the step a request may reach before results are cleared. */
const CLEAR_FROM_FRACTION = 0.85;

/**
 * Fraction of the step a chat may reach before results are cleared ahead of
 * the tasks it starts. Each task begins with a copy of the chat, so near the
 * step every one of them would make the same clearing for itself. Lower than
 * {@link CLEAR_FROM_FRACTION}, since what a task reads comes on top.
 */
const CLEAR_FOR_TASKS_FROM_FRACTION = 0.7;

/** Fraction of the step a clearing aims to bring the request down to. */
const CLEAR_TO_FRACTION = 0.45;

/**
 * Least a clearing must free, as a fraction of the step. Each clearing
 * rewrites the cached prefix from the first result it clears, or from further
 * back where no cache mark is left near it, so one that frees little costs
 * more than it saves, and a history whose bulk is not tool results would
 * otherwise clear a sliver on every step.
 */
const MIN_CLEARED_FRACTION = 0.2;

/** Newest results always sent whole: the ones the model is working from. */
const KEPT_NEWEST_RESULTS = 3;

/**
 * Characters per token, to estimate what a result occupies. A selection
 * heuristic, as the rollover's character budget is: the trigger reads the
 * tokens the provider reported, and this only decides how far back to clear.
 * Low on purpose, since Haiku 5.5's tokenizer and the JSON and markup tools
 * return run denser than prose.
 */
const CHARACTERS_PER_TOKEN = 3;

/** Tokens an image or other file in a result is counted as. */
const TOKENS_PER_FILE = 1_600;

/**
 * Characters of text under which a result is always sent whole. A placeholder
 * runs to about 250 characters, so clearing a short result saves little or
 * makes the request longer, and short results (an exit code, a saved note)
 * are the cheapest record of what a call did.
 */
const MIN_CLEARED_CHARACTERS = 2_000;

/** Tokens the placeholder that replaces a result is counted as. */
const PLACEHOLDER_TOKENS = 90;

/**
 * Characters from which a string in a call's input is cleared, where inputs
 * are cleared at all.
 */
const MIN_CLEARED_INPUT_CHARACTERS = 1_000;

/**
 * Treat every model as priced higher from this many prompt tokens, so an eval
 * reaches clearing and the summarized rollover in a few turns on a model whose
 * provider lists no step (a subscription, say). Lowers a listed step, never
 * raises one.
 */
const PRICE_STEP_OVERRIDE_ENV_VAR = "INSTRUMENT_PRICE_STEP_OVERRIDE";

/**
 * The model's price step, from its own list or, for a key's list that carries
 * no prices, from what our API serves (`servedPriceStep`).
 */
function priceStepOf(model: AIGatewayModel.Type): number | undefined {
  const listed =
    model.pricing?.higherPriceFromPromptTokens ?? servedPriceStep(model);
  const override = Number(process.env[PRICE_STEP_OVERRIDE_ENV_VAR]);
  if (!Number.isFinite(override) || override <= 0) {
    return listed;
  }
  return Math.min(listed ?? Infinity, Math.floor(override));
}

/**
 * The prompt size clearing keeps a request under: the price step or the
 * usable window, whichever is smaller, or undefined when neither is known.
 */
function clearingStepOf(
  model: AIGatewayModel.Type,
  usableTokens: number | undefined,
): number | undefined {
  const step = Math.min(
    priceStepOf(model) ?? Infinity,
    usableTokens ?? Infinity,
  );
  return Number.isFinite(step) ? step : undefined;
}

/**
 * Where the agent starts making room for a model: the point a request may
 * reach before older tool results are cleared, or the conversation is
 * summarized when nothing is left worth clearing ({@link CLEAR_FROM_FRACTION}
 * of the clearing step), and what sets that step. Undefined for a model with
 * neither a known window nor a price step, where room is made only when the
 * provider refuses a request for size.
 */
export function contextLimit(model: AIGatewayModel.Type):
  | {
      /** Why the step is where it is. */
      reason: "priceStep" | "replyReserve" | "workingLimit";
      /** Tokens the request may reach before room is made. */
      tokens: number;
      /** The model's whole window, where it is known. */
      window?: number;
      /** What the window keeps free for the reply, where it is known. */
      replyReserve?: number;
      /** The working limit the model's provider names, where it names one. */
      workingLimit?: number;
    }
  | undefined {
  const window = effectiveContextLength(model);
  const { autoCompactTokenLimit } = model;
  const usable = usableContextTokens(window, undefined, autoCompactTokenLimit);
  const step = clearingStepOf(model, usable);
  if (step === undefined) {
    return undefined;
  }
  const priceStep = priceStepOf(model);
  const uncapped = usableContextTokens(window);
  const reason =
    priceStep !== undefined && priceStep <= step
      ? "priceStep"
      : autoCompactTokenLimit !== undefined && usable === autoCompactTokenLimit
        ? "workingLimit"
        : "replyReserve";
  return {
    reason,
    tokens: Math.floor(step * CLEAR_FROM_FRACTION),
    ...(window !== undefined && { window }),
    ...(window !== undefined &&
      uncapped !== undefined && { replyReserve: window - uncapped }),
    ...(autoCompactTokenLimit !== undefined && {
      workingLimit: autoCompactTokenLimit,
    }),
  };
}

/** A stored tool call whose result or input may be cleared. */
interface ClearableResult {
  messageId: StoreId.Message;
  partId: StoreId.Part;
  toolCallId: string;
  toolName: string;
}

/** What a result is sent as: its text, and the files beside it. */
interface RenderedResult {
  files: number;
  text: string;
}

/**
 * Whether a result may be cleared: one the app's tool returned, and that
 * carries no instructions the model is working under.
 */
function isClearable(
  part: SessionMessagePart.Type,
): part is SessionMessagePart.ToolPart {
  if (
    !isToolPart(part) ||
    part.state !== "output-available" ||
    part.providerExecuted === true ||
    part.type === "tool-load_skill"
  ) {
    return false;
  }
  const output: unknown = part.output;
  return !(
    typeof output === "object" &&
    output !== null &&
    ("browserSkill" in output ||
      "appGuides" in output ||
      "repoInstructions" in output)
  );
}

/**
 * Every clearable result in `messages` that is sent at a size worth clearing,
 * oldest first.
 */
function clearableResults(
  messages: readonly SessionMessage.WithParts[],
  rendered: ReadonlyMap<string, RenderedResult>,
): ClearableResult[] {
  return messages.flatMap((message) =>
    message.parts
      .filter(isClearable)
      .filter((part) => {
        const result = rendered.get(part.toolCallId);
        return (
          result !== undefined &&
          (result.files > 0 || result.text.length >= MIN_CLEARED_CHARACTERS)
        );
      })
      .map((part) => ({
        messageId: message.id,
        partId: part.metadata.id,
        toolCallId: part.toolCallId,
        toolName: part.type.slice("tool-".length),
      })),
  );
}

/**
 * A call's input with every string in it of at least
 * {@link MIN_CLEARED_INPUT_CHARACTERS} replaced by a line saying how long it
 * was, and how many characters that takes out; undefined when nothing in it
 * is that long.
 */
function clearedInput(
  input: unknown,
): { characters: number; input: Record<string, unknown> } | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return undefined;
  }
  let characters = 0;
  const cleared = Object.fromEntries(
    Object.entries(input).map(([key, value]) => {
      if (
        typeof value !== "string" ||
        value.length < MIN_CLEARED_INPUT_CHARACTERS
      ) {
        return [key, value];
      }
      const stub = `[${value.length} characters cleared from context]`;
      characters += value.length - stub.length;
      return [key, stub];
    }),
  );
  return characters === 0 ? undefined : { characters, input: cleared };
}

/**
 * Every stored tool call in `messages` whose input may be cleared, oldest
 * first: not one that handed over an app guide, since a guide the model wrote
 * (`app guide <slug> <<EOF`) is in front of it only in that command, and the
 * request gate reads the hand-off from the history; and not a message sent
 * with `send_to_user`, which the user can still see and ask about, and the
 * model reads only there.
 */
function toolCalls(
  messages: readonly SessionMessage.WithParts[],
): { messageId: StoreId.Message; part: SessionMessagePart.ToolPart }[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) =>
      isToolPart(part) &&
      part.providerExecuted !== true &&
      part.type !== "tool-send_to_user" &&
      !handsOverAppGuides(part)
        ? [{ messageId: message.id, part }]
        : [],
    ),
  );
}

function handsOverAppGuides(part: SessionMessagePart.ToolPart): boolean {
  const output: unknown = part.state === "output-available" && part.output;
  return typeof output === "object" && output !== null && "appGuides" in output;
}

/**
 * The last message whose results are cleared, from the clearings recorded in
 * `messages`; undefined where none is.
 */
export function toolResultsClearedThrough(
  messages: readonly SessionMessage.WithParts[],
): StoreId.Message | undefined {
  return furthestClearing(messages, () => true);
}

/**
 * The last call the window's first clearing covers. Everything a request sends
 * up to its result stays the same through every later clearing, unless a later
 * one clears long inputs the first left whole.
 */
export function firstClearedThroughCall(
  messages: readonly SessionMessage.WithParts[],
): string | undefined {
  const ends = new Set(
    messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "data-toolResultsCleared" ? [part.data.through] : [],
      ),
    ),
  );
  // The first the window still has: a message carried across a rollover can
  // hold a clearing that ended before it.
  return messages
    .find((message) => ends.has(message.id))
    ?.parts.filter(isToolPart)
    .findLast((part) => part.providerExecuted !== true)?.toolCallId;
}

/** The last message whose calls' inputs are cleared, as well as their results. */
function inputsClearedThrough(
  messages: readonly SessionMessage.WithParts[],
): StoreId.Message | undefined {
  return furthestClearing(messages, ({ inputsWhole }) => inputsWhole !== true);
}

/** The furthest `through` among the clearings in `messages` that `counts` takes. */
function furthestClearing(
  messages: readonly SessionMessage.WithParts[],
  counts: (clearing: { inputsWhole?: boolean }) => boolean,
): StoreId.Message | undefined {
  let through: StoreId.Message | undefined;
  for (const message of messages) {
    for (const part of message.parts) {
      if (
        part.type === "data-toolResultsCleared" &&
        counts(part.data) &&
        (through === undefined || part.data.through > through)
      ) {
        through = part.data.through;
      }
    }
  }
  return through;
}

/**
 * Whether a model reported a count since the newest clearing was recorded.
 * A clearing is recorded on the newest message, whose count is the one it
 * answered; until a later request is measured, that count says nothing of
 * the request the clearing made, so a retry with no new count (after a
 * failed reply) would clear again or summarize on the count already acted on.
 */
export function measuredSinceClearing(
  messages: readonly SessionMessage.WithParts[],
): boolean {
  return messagesSinceClearing(messages).some(
    (message) =>
      message.role === "assistant" &&
      message.metadata.usage?.inputTokens !== undefined,
  );
}

/** The messages after the one the newest clearing is recorded on, or all of them. */
function messagesSinceClearing(
  messages: readonly SessionMessage.WithParts[],
): readonly SessionMessage.WithParts[] {
  const cleared = messages.findLastIndex((message) =>
    message.parts.some((part) => part.type === "data-toolResultsCleared"),
  );
  return messages.slice(cleared + 1);
}

/**
 * Tokens the request about to be sent is expected to hold: what the model
 * reported for the newest request it measured, plus the encrypted reasoning
 * the request sends and that count leaves out (`unreportedReasoningTokens`,
 * as `contextOccupancyFromMessages` adds it), plus what that request's reply and the
 * results of its calls add. Undefined when the newest count came from another
 * model, whose tokenizer and price this says nothing about.
 */
export function projectedPromptTokens({
  messages,
  modelId,
  sent = messages,
  tokensOf,
}: {
  messages: readonly SessionMessage.WithParts[];
  modelId: string;
  /** What the request sends of `messages`. */
  sent?: readonly SessionMessage.WithParts[];
  tokensOf: (toolCallId: string) => number;
}): number | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant") {
      continue;
    }
    const usage = message.metadata.usage;
    if (
      usage?.inputTokens === undefined ||
      !Number.isFinite(usage.inputTokens)
    ) {
      continue;
    }
    if (message.metadata.modelId !== modelId) {
      return undefined;
    }
    let added = usage.outputTokens ?? 0;
    for (const later of messages.slice(index)) {
      for (const part of later.parts) {
        if (isToolPart(part)) {
          added += tokensOf(part.toolCallId);
        }
      }
    }
    return (
      usage.inputTokens + unreportedReasoningTokens(sent, message.id) + added
    );
  }
  return undefined;
}

/**
 * Where the next clearing ends, or undefined when none is due: the request is
 * not near the step, or clearing would not free enough to be worth the
 * rebuilt prefix. Clears whole messages, oldest first, from past the last
 * clearing until the estimate is under the target, and never the newest
 * {@link KEPT_NEWEST_RESULTS} calls with something to clear.
 */
export function nextToolResultClearing({
  fromFraction = CLEAR_FROM_FRACTION,
  projectedTokens,
  results,
  stepTokens,
  through,
}: {
  /** Fraction of the step the request may reach before one is due. */
  fromFraction?: number;
  projectedTokens: number;
  /**
   * The calls in the window with something to clear, oldest first, with the
   * tokens clearing each would free.
   */
  results: readonly { messageId: StoreId.Message; tokens: number }[];
  /** The prompt size the request is kept under (`clearingStepOf`). */
  stepTokens: number;
  /** Where the clearing in force ends. */
  through: StoreId.Message | undefined;
}): { results: number; through: StoreId.Message } | undefined {
  if (projectedTokens < stepTokens * fromFraction) {
    return undefined;
  }
  const open = results.filter(
    (result) => through === undefined || result.messageId > through,
  );
  const keptFrom = open.at(-KEPT_NEWEST_RESULTS)?.messageId;
  if (keptFrom === undefined || open.length <= KEPT_NEWEST_RESULTS) {
    return undefined;
  }
  const wanted = projectedTokens - stepTokens * CLEAR_TO_FRACTION;
  let freed = 0;
  let cleared = 0;
  let end: StoreId.Message | undefined;
  for (const result of open) {
    if (result.messageId >= keptFrom) {
      break;
    }
    // A clearing ends on a message, so every result in the last one goes.
    if (freed >= wanted && result.messageId !== end) {
      break;
    }
    freed += result.tokens;
    cleared += 1;
    end = result.messageId;
  }
  if (end === undefined || freed < stepTokens * MIN_CLEARED_FRACTION) {
    return undefined;
  }
  return { results: cleared, through: end };
}

/**
 * The next clearing: of results alone where that frees enough, else of the
 * long strings in calls' inputs too. Undefined when neither would.
 */
function dueClearing({
  messages,
  results,
  tokensOf,
  ...due
}: {
  fromFraction?: number;
  messages: readonly SessionMessage.WithParts[];
  projectedTokens: number;
  results: readonly ClearableResult[];
  stepTokens: number;
  through: StoreId.Message | undefined;
  tokensOf: (toolCallId: string) => number;
}):
  | { inputsWhole?: boolean; results: number; through: StoreId.Message }
  | undefined {
  const next = (withInputs: boolean) =>
    nextToolResultClearing({
      ...due,
      results: savings(messages, results, tokensOf, withInputs),
    });
  const ofResults = next(false);
  return ofResults === undefined
    ? next(true)
    : { ...ofResults, inputsWhole: true };
}

/** The tool results in `messages`, by call id, as they are sent. */
function renderedToolResults(
  messages: readonly ModelMessage[],
): Map<string, RenderedResult> {
  const rendered = new Map<string, RenderedResult>();
  for (const message of messages) {
    if (message.role !== "tool" || typeof message.content === "string") {
      continue;
    }
    for (const part of message.content) {
      if (part.type === "tool-result") {
        rendered.set(part.toolCallId, renderedOutput(part.output));
      }
    }
  }
  return rendered;
}

export function renderedOutput(
  output: Extract<
    Extract<ModelMessage, { role: "tool" }>["content"][number],
    { type: "tool-result" }
  >["output"],
): RenderedResult {
  switch (output.type) {
    case "text":
    case "error-text": {
      return { files: 0, text: output.value };
    }
    case "json":
    case "error-json": {
      return { files: 0, text: JSON.stringify(output.value, null, 2) };
    }
    case "content": {
      const texts: string[] = [];
      let files = 0;
      for (const item of output.value) {
        if (item.type === "text") {
          texts.push(item.text);
        } else {
          files += 1;
        }
      }
      return { files, text: texts.join("\n\n") };
    }
    case "execution-denied": {
      return { files: 0, text: output.reason ?? "" };
    }
  }
}

function estimatedTokens({ files, text }: RenderedResult): number {
  return Math.ceil(estimatedTokensOf(text.length, files));
}

/** Tokens `characters` of text and `files` images or other files are estimated at. */
export function estimatedTokensOf(characters: number, files = 0): number {
  return characters / CHARACTERS_PER_TOKEN + files * TOKENS_PER_FILE;
}

/** Where a cleared result is saved, in the chat's work folder. */
function savedResultPath(partId: StoreId.Part): string {
  return path.posix.join(CHAT_FOLDER_NAMES.toolOutput, `${partId}.txt`);
}

/** What the model is sent in place of a cleared result. */
function clearedResultText({
  characters,
  partId,
  toolName,
}: {
  characters: number;
  partId: StoreId.Part;
  toolName: string;
}): string {
  return `[This ${toolName} result (${characters} characters) was cleared from context to save space. It was saved to $${FOLDER_VARIABLES.work}/${savedResultPath(partId)}: read that file if you need it again, or repeat the call if the file is missing and the call is safe to repeat.]`;
}

/**
 * `messages` with each result named in `placeholders` sent as its text, and
 * the long strings of each call in `calls` cleared from its input.
 */
function withToolResultsCleared(
  messages: readonly ModelMessage[],
  placeholders: ReadonlyMap<string, string>,
  calls: ReadonlySet<string>,
): ModelMessage[] {
  return messages.map((message) => {
    if (message.role === "assistant" && typeof message.content !== "string") {
      return {
        ...message,
        content: message.content.map((part) => {
          const cleared =
            part.type === "tool-call" && calls.has(part.toolCallId)
              ? clearedInput(part.input)
              : undefined;
          return cleared === undefined
            ? part
            : { ...part, input: cleared.input };
        }),
      };
    }
    if (message.role !== "tool" || typeof message.content === "string") {
      return message;
    }
    return {
      ...message,
      content: message.content.map((part) => {
        const placeholder =
          part.type === "tool-result"
            ? placeholders.get(part.toolCallId)
            : undefined;
        return placeholder === undefined
          ? part
          : { ...part, output: { type: "text", value: placeholder } };
      }),
    };
  });
}

/**
 * The request's messages with old tool results cleared: the clearing in
 * force, and a new one first when the request is near its step
 * (`clearingStepOf`) and recording it succeeds. A clearing that cannot be recorded is not
 * applied, so the request reads only what is stored.
 *
 * `summaryDue` says the request is near the step with nothing left worth
 * clearing, which is when the conversation is summarized instead
 * (`prepareModelMessages`). Undefined when `readOnly` and a new clearing is
 * due, since that would be recorded.
 */
export async function clearOldToolResults({
  chatId,
  messages,
  model,
  modelMessages,
  readOnly = false,
  sent,
  sessionId,
  usableTokens,
}: {
  chatId: ChatId;
  /** The stored messages the request is built from, oldest first. */
  messages: readonly SessionMessage.WithParts[];
  model: AIGatewayModel.Type;
  modelMessages: ModelMessage[];
  readOnly?: boolean;
  /** What the request sends of `messages`, before it is converted. */
  sent: readonly SessionMessage.WithParts[];
  sessionId: StoreId.Session;
  /** The model's usable context window, when it has one. */
  usableTokens: number | undefined;
}): Promise<
  | {
      messages: ModelMessage[];
      /** Whether this call recorded a clearing. */
      recorded: boolean;
      summaryDue: boolean;
    }
  | undefined
> {
  const rendered = renderedToolResults(modelMessages);
  const tokensOf = (toolCallId: string) => {
    const result = rendered.get(toolCallId);
    return result === undefined ? 0 : estimatedTokens(result);
  };
  const results = clearableResults(messages, rendered);
  let through = toolResultsClearedThrough(messages);

  const stepTokens = clearingStepOf(model, usableTokens);
  const projectedTokens =
    stepTokens === undefined || !measuredSinceClearing(messages)
      ? undefined
      : projectedPromptTokens({
          messages,
          modelId: model.canonicalId,
          sent,
          tokensOf,
        });
  const next =
    stepTokens === undefined || projectedTokens === undefined
      ? undefined
      : dueClearing({
          messages,
          projectedTokens,
          results,
          stepTokens,
          through,
          tokensOf,
        });
  const newest = messages.at(-1);

  if (next !== undefined && newest !== undefined) {
    if (readOnly) {
      return undefined;
    }
    const saved = await recordClearing({
      chatId,
      clearing: next,
      messageId: newest.id,
      sessionId,
    });
    if (saved.isOk()) {
      through = next.through;
    }
  }
  // Every cleared result's file, not only the newly cleared ones': a
  // result cleared before a boundary that is now lifted was never saved,
  // and the work folder is this computer's, so a chat carried on from
  // another one has none of them.
  if (!readOnly && through !== undefined) {
    const clearedThrough = through;
    await saveClearedResults({
      chatId,
      rendered,
      results: results.filter((result) => result.messageId <= clearedThrough),
    });
  }

  return {
    messages: withRecordedClearing({ messages, modelMessages, through }),
    recorded: through !== toolResultsClearedThrough(messages),
    summaryDue:
      next === undefined &&
      stepTokens !== undefined &&
      projectedTokens !== undefined &&
      projectedTokens >= stepTokens * CLEAR_FROM_FRACTION,
  };
}

function recordClearing({
  chatId,
  clearing,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  clearing: {
    inputsWhole?: boolean;
    results: number;
    through: StoreId.Message;
  };
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}) {
  return ChatWrites.savePart(
    {
      data: clearing,
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-toolResultsCleared",
    },
    chatId,
  );
}

/**
 * Clears old results ahead of the tasks `calling`, the chat's reply in
 * flight, is about to start, and whether the tasks are to wait for the
 * chat's next step: a provider's cache has the shorter history only once the
 * chat has sent it. Worked out from the messages before the reply alone, so
 * every task one reply starts gets the same answer, and false where nothing
 * was cleared, or was since the last count, so the next try always starts.
 */
export async function clearForTasks({
  before,
  calling,
  chatId,
  model,
  modelMessages,
  sessionId,
}: {
  /** The stored messages before `calling` that the chat's request sends. */
  before: readonly SessionMessage.WithParts[];
  calling: SessionMessage.WithParts;
  chatId: ChatId;
  model: AIGatewayModel.Type;
  /** `before` as it is sent. */
  modelMessages: readonly ModelMessage[];
  sessionId: StoreId.Session;
}): Promise<boolean> {
  if (calling.parts.some((part) => part.type === "data-toolResultsCleared")) {
    return true;
  }
  const stepTokens = clearingStepOf(
    model,
    usableContextTokens(
      effectiveContextLength(model),
      undefined,
      model.autoCompactTokenLimit,
    ),
  );
  if (stepTokens === undefined || !measuredSinceClearing(before)) {
    return false;
  }
  const rendered = renderedToolResults(modelMessages);
  const tokensOf = (toolCallId: string) => {
    const result = rendered.get(toolCallId);
    return result === undefined ? 0 : estimatedTokens(result);
  };
  const projectedTokens = projectedPromptTokens({
    messages: before,
    modelId: model.canonicalId,
    tokensOf,
  });
  const clearing =
    projectedTokens === undefined
      ? undefined
      : dueClearing({
          fromFraction: CLEAR_FOR_TASKS_FROM_FRACTION,
          messages: before,
          projectedTokens,
          results: clearableResults(before, rendered),
          stepTokens,
          through: toolResultsClearedThrough(before),
          tokensOf,
        });
  if (clearing === undefined) {
    return false;
  }
  return (
    await recordClearing({
      chatId,
      clearing,
      messageId: calling.id,
      sessionId,
    })
  ).isOk();
}

/**
 * `modelMessages` with every clearable result in `messages` up to and
 * including `through` sent as its placeholder, and the long inputs a recorded
 * clearing took cleared: read from the stored messages and the bytes each
 * result is sent as alone, so every request assembles the same history until
 * the next clearing.
 */
export function withRecordedClearing({
  messages,
  modelMessages,
  through,
}: {
  messages: readonly SessionMessage.WithParts[];
  modelMessages: ModelMessage[];
  through: StoreId.Message | undefined;
}): ModelMessage[] {
  if (through === undefined) {
    return modelMessages;
  }
  const rendered = renderedToolResults(modelMessages);
  const placeholders = new Map(
    clearableResults(messages, rendered)
      .filter((result) => result.messageId <= through)
      .map((result) => [
        result.toolCallId,
        clearedResultText({
          characters: rendered.get(result.toolCallId)?.text.length ?? 0,
          partId: result.partId,
          toolName: result.toolName,
        }),
      ]),
  );
  const inputsThrough = inputsClearedThrough(messages);
  const callsThrough = new Set(
    inputsThrough === undefined
      ? []
      : toolCalls(messages)
          .filter((call) => call.messageId <= inputsThrough)
          .map((call) => call.part.toolCallId),
  );
  return withToolResultsCleared(modelMessages, placeholders, callsThrough);
}

/**
 * What clearing each call in `messages` would free, for the calls with
 * something to clear, oldest first: its result as sent less the placeholder,
 * when the result is clearable, and, `withInputs`, the long strings of its
 * input.
 */
function savings(
  messages: readonly SessionMessage.WithParts[],
  results: readonly ClearableResult[],
  tokensOf: (toolCallId: string) => number,
  withInputs: boolean,
): { messageId: StoreId.Message; tokens: number }[] {
  const clearable = new Set(results.map((result) => result.toolCallId));
  return toolCalls(messages).flatMap(({ messageId, part }) => {
    const result = clearable.has(part.toolCallId)
      ? tokensOf(part.toolCallId) - PLACEHOLDER_TOKENS
      : 0;
    const input = withInputs
      ? Math.floor(
          (clearedInput(part.input)?.characters ?? 0) / CHARACTERS_PER_TOKEN,
        )
      : 0;
    return result + input > 0 ? [{ messageId, tokens: result + input }] : [];
  });
}

/**
 * Each cleared result not yet in the work folder written where its
 * placeholder says, as the model was sent it. Best effort: a result that could not be saved is still
 * cleared, and its placeholder says to repeat the call.
 */
export async function saveClearedResults({
  chatId,
  rendered,
  results,
}: {
  chatId: ChatId;
  rendered: ReadonlyMap<string, RenderedResult>;
  results: readonly ClearableResult[];
}): Promise<void> {
  const reportClearingFailure = (error: unknown) =>
    report(error, {
      area: "tool-result-clearing",
      chatId,
    });
  const folder = path.join(workDir(chatId), CHAT_FOLDER_NAMES.toolOutput);
  try {
    // Written as the app, outside every sandbox, in a folder a program the
    // agent ran can put a link in; `wx` below refuses one at the file's name.
    ownWorkFolder(folder, { make: true });
  } catch (error) {
    reportClearingFailure(error);
    return;
  }
  // One listing, so a request whose results are all saved writes nothing.
  let saved: ReadonlySet<string>;
  try {
    saved = new Set(await fs.readdir(folder));
  } catch (error) {
    reportClearingFailure(error);
    return;
  }
  await Promise.all(
    results.map(async (result) => {
      const output = rendered.get(result.toolCallId);
      if (
        output === undefined ||
        saved.has(path.basename(savedResultPath(result.partId)))
      ) {
        return;
      }
      const files =
        output.files > 0
          ? `\n\n[${output.files} file(s) the result carried are not saved here]`
          : "";
      try {
        // Never over a file already there: the tool's own copy of its whole
        // output (`web_fetch` spills under the same name), or an earlier save
        // of the same result.
        await fs.writeFile(
          path.join(workDir(chatId), savedResultPath(result.partId)),
          `${output.text}${files}`,
          { encoding: "utf8", flag: "wx" },
        );
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          )
        ) {
          reportClearingFailure(error);
        }
      }
    }),
  );
}

/**
 * Bytes kept from each end of the text of a result carried across a rollover
 * (`carriedStep`): what a command's output is already cut to, so a command's
 * result goes across whole and only a larger one, such as a long file read,
 * loses its middle, since the carried step lands in a window drawn to be
 * small. Results that carry instructions are sent whole, as they are never
 * cleared either.
 */
const CARRIED_RESULT_END_BYTES = TRUNCATE_HEAD_BYTES;

type ToolResultOutput = Extract<
  Extract<ModelMessage, { role: "tool" }>["content"][number],
  { type: "tool-result" }
>["output"];

/** `modelMessages` with the results of the `carried` step cut to size. */
export function withCarriedResultsCapped({
  carried,
  modelMessages,
}: {
  carried: SessionMessage.WithParts | undefined;
  modelMessages: ModelMessage[];
}): ModelMessage[] {
  const ids = new Set(
    carried?.parts.filter(isClearable).map((part) => part.toolCallId),
  );
  if (ids.size === 0) {
    return modelMessages;
  }
  return modelMessages.map((message) => {
    if (message.role !== "tool" || typeof message.content === "string") {
      return message;
    }
    return {
      ...message,
      content: message.content.map((part) => {
        const output =
          part.type === "tool-result" && ids.has(part.toolCallId)
            ? cappedOutput(part.output)
            : undefined;
        return output === undefined ? part : { ...part, output };
      }),
    };
  });
}

function cappedText(text: string): string | undefined {
  const cut = truncateMiddle(text, {
    headBytes: CARRIED_RESULT_END_BYTES,
    tailBytes: CARRIED_RESULT_END_BYTES,
  });
  return cut.truncated ? cut.content : undefined;
}

/** `output` with its text cut to size, or undefined when it fits. */
function cappedOutput(output: ToolResultOutput): ToolResultOutput | undefined {
  switch (output.type) {
    case "text":
    case "error-text": {
      const value = cappedText(output.value);
      return value === undefined ? undefined : { ...output, value };
    }
    case "json":
    case "error-json": {
      const value = cappedText(JSON.stringify(output.value, null, 2));
      return value === undefined
        ? undefined
        : { type: output.type === "json" ? "text" : "error-text", value };
    }
    case "content": {
      let cut = false;
      const value = output.value.map((item) => {
        const text = item.type === "text" ? cappedText(item.text) : undefined;
        if (text === undefined) {
          return item;
        }
        cut = true;
        return { ...item, text };
      });
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set inside the map callback
      return cut ? { ...output, value } : undefined;
    }
    case "execution-denied": {
      return undefined;
    }
  }
}
