import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { asSchema, type ModelMessage } from "ai";
import path from "node:path";
import { z } from "zod";

import { type AnyAgent } from "../agents/types";
import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { ChatReads } from "./chat-reads";
import {
  prepareModelMessages,
  requestNotesIn,
  WouldRecord,
} from "./prepare-model-messages";
import { baselineInForce } from "./session-baseline";
import { estimatedTokensOf, renderedOutput } from "./tool-result-clearing";

/**
 * What the session's next request is made of, for the context ring's
 * breakdown: each kind of content in it, the tool results and turns in it,
 * and what the session records of the window. A read: nothing is recorded,
 * and nothing here reaches the model.
 *
 * Each piece is estimated as tool-result clearing estimates a result, then
 * every count is scaled by one factor so the parts add up to the input tokens
 * the provider last reported, which is what the ring shows. So the total is
 * the provider's, and how it divides is an estimate.
 */

const CONTEXT_PART_KINDS = [
  "instructions",
  "tools",
  "setup",
  "memories",
  "messages",
  "toolResults",
  "images",
] as const;

type PartKind = (typeof CONTEXT_PART_KINDS)[number];

export const ContextBreakdownSchema = z.object({
  /** The input tokens the provider last reported, which the parts add up to. */
  inputTokens: z.number(),
  /**
   * What the next request records first, when it would leave older replies
   * out (a rollover) or clear older tool results, in which case the request
   * is not built and there are no parts.
   */
  next: z.enum(["clearing", "rollover"]).optional(),
  /** Tokens of each kind, in `CONTEXT_PART_KINDS` order; absent with `next`. */
  parts: z
    .array(z.object({ kind: z.enum(CONTEXT_PART_KINDS), tokens: z.number() }))
    .optional(),
  /** The rollover in force, from its stored mark. */
  rollover: z
    .object({
      at: z.date(),
      droppedMessages: z.number(),
      retainedUserMessages: z.number(),
    })
    .optional(),
  /** Each tool result the request sends, largest first. */
  toolResults: z.array(
    z.object({
      /** The file, page, command or search it was about, where its call names one. */
      about: z.string().optional(),
      tokens: z.number(),
      toolName: z.string(),
    }),
  ),
  /** Each turn's messages, oldest first: the person's words, the replies and the calls. */
  turns: z.array(
    z.object({
      /** The first line of what the person wrote; absent for a turn the app started. */
      label: z.string().optional(),
      tokens: z.number(),
    }),
  ),
});

export type ContextBreakdown = z.output<typeof ContextBreakdownSchema>;

/** The notes that are the chat's memory and instructions. */
const MEMORY_NOTES = new Set([
  "data-memory",
  "data-project",
  "data-workspaceInstructions",
]);

/** The notes that say which skills the chat's folders bring, as the context message does. */
const SETUP_NOTES = new Set(["data-folderSkills"]);

/**
 * What a user turn's text is: the person's words, or what the app added,
 * where a request note is one said again just before the reply it went out
 * with, and so part of the turn it is in.
 */
type TextRole = "memories" | "note" | "requestNote" | "setup" | "typed";

const USER_MESSAGE_TAGS = new Set(["<user_message>", "</user_message>"]);

const MAX_LABEL_CHARACTERS = 200;

export async function contextBreakdown({
  agent,
  chatId,
  fallbackModel,
  model,
  sessionId,
  signal,
}: {
  agent: AnyAgent;
  chatId: ChatId;
  /**
   * The model to build the request for when `model` is not the one that
   * answered last, since a request for it would first record the switch.
   */
  fallbackModel?: AIGatewayModel.Type;
  model: AIGatewayModel.Type;
  sessionId: StoreId.Session;
  signal: AbortSignal;
}): Promise<ContextBreakdown> {
  const { inputTokens } = await ChatReads.contextTokens({
    chatId,
    sessionId,
  }).unwrapOr({ inputTokens: 0 });
  const rollover = await rolloverInForce(chatId, sessionId);
  const empty = { inputTokens, ...(rollover && { rollover }) };

  const notes = new Map<string, TextRole>();
  const build = (asked: AIGatewayModel.Type) =>
    prepareModelMessages({
      agent,
      chatId,
      model: asked,
      onNote: ({ part, text }) => {
        notes.set(
          text,
          part === undefined
            ? "note"
            : MEMORY_NOTES.has(part.type)
              ? "memories"
              : SETUP_NOTES.has(part.type)
                ? "setup"
                : part.type === "data-fromChat"
                  ? "typed"
                  : "note",
        );
      },
      readOnly: true,
      sessionId,
      signal,
    });
  let built = await build(model);
  if (
    built.isErr() &&
    built.error instanceof WouldRecord &&
    built.error.what === "modelChange" &&
    fallbackModel !== undefined
  ) {
    built = await build(fallbackModel);
  }
  if (built.isErr()) {
    const what =
      built.error instanceof WouldRecord ? built.error.what : undefined;
    return {
      ...empty,
      ...((what === "rollover" || what === "clearing") && { next: what }),
      toolResults: [],
      turns: [],
    };
  }
  const messages = built.value;

  const history = await ChatReads.history({ chatId, sessionId });
  const setupTexts = new Set(
    history.isOk()
      ? baselineInForce(history.value).flatMap((message) =>
          message.metadata.realRole === "system"
            ? []
            : message.parts.flatMap((part) =>
                part.type === "text" ? [part.text] : [],
              ),
        )
      : [],
  );
  const requestNoteTexts = new Set([
    ...(await ChatReads.developerHistory({ chatId, sessionId }).unwrapOr([]))
      .flatMap(({ parts }) => parts)
      .flatMap((part) =>
        part.type === "data-requestNote" ? [part.data.text] : [],
      ),
    ...requestNotesIn(messages).map(({ text }) => text),
  ]);
  const roleOf = (text: string): TextRole =>
    setupTexts.has(text)
      ? "setup"
      : (notes.get(text) ??
        (requestNoteTexts.has(text)
          ? "requestNote"
          : USER_MESSAGE_TAGS.has(text)
            ? "note"
            : "typed"));

  const counted = countRequest(messages, roleOf);
  counted.estimates.tools = await toolDefinitionTokens(agent, chatId, model);

  const estimated = CONTEXT_PART_KINDS.reduce(
    (sum, kind) => sum + counted.estimates[kind],
    0,
  );
  const scale = inputTokens > 0 && estimated > 0 ? inputTokens / estimated : 1;
  const total = inputTokens > 0 ? inputTokens : Math.round(estimated);

  return {
    ...empty,
    parts: roundedToTotal(
      CONTEXT_PART_KINDS.map((kind) => ({
        kind,
        tokens: counted.estimates[kind] * scale,
      })),
      total,
    ),
    toolResults: counted.toolResults
      .map((result) => ({
        ...result,
        tokens: Math.round(result.tokens * scale),
      }))
      .toSorted((a, b) => b.tokens - a.tokens),
    turns: counted.turns.map((turn) => ({
      ...turn,
      tokens: Math.round(turn.tokens * scale),
    })),
  };
}

/** Each kind's estimate, and the tool results and turns, in the request as built. */
function countRequest(
  messages: readonly ModelMessage[],
  roleOf: (text: string) => TextRole,
) {
  const estimates: Record<PartKind, number> = {
    images: 0,
    instructions: 0,
    memories: 0,
    messages: 0,
    setup: 0,
    toolResults: 0,
    tools: 0,
  };
  const toolResults: ContextBreakdown["toolResults"] = [];
  const turns: ContextBreakdown["turns"] = [];
  const calls = new Map<string, unknown>();
  let previousRole: ModelMessage["role"] | undefined;

  const addToTurn = (tokens: number) => {
    const turn = turns.at(-1);
    if (turn === undefined) {
      turns.push({ tokens });
    } else {
      turn.tokens += tokens;
    }
  };
  const addMessage = (characters: number) => {
    const tokens = estimatedTokensOf(characters);
    estimates.messages += tokens;
    addToTurn(tokens);
  };
  const addResult = (
    part: Extract<
      Extract<ModelMessage, { role: "tool" }>["content"][number],
      { type: "tool-result" }
    >,
  ) => {
    const { files, text } = renderedOutput(part.output);
    const tokens = estimatedTokensOf(text.length);
    estimates.toolResults += tokens;
    estimates.images += estimatedTokensOf(0, files);
    const about = aboutCall(calls.get(part.toolCallId));
    toolResults.push({
      ...(about !== undefined && { about }),
      tokens,
      toolName: part.toolName,
    });
  };

  for (const message of messages) {
    if (message.role === "system") {
      estimates.instructions += estimatedTokensOf(message.content.length);
      continue;
    }
    if (message.role === "tool") {
      for (const part of message.content) {
        if (part.type === "tool-result") {
          addResult(part);
        }
      }
      previousRole = message.role;
      continue;
    }
    const content =
      typeof message.content === "string"
        ? [{ text: message.content, type: "text" as const }]
        : message.content;

    if (message.role === "user") {
      const texts = content.flatMap((part) =>
        part.type === "text"
          ? [{ role: roleOf(part.text), text: part.text }]
          : [],
      );
      const typed = texts.find(({ role }) => role === "typed");
      const hasFile = content.some((part) => part.type !== "text");
      const startsTurn =
        typed !== undefined ||
        hasFile ||
        (previousRole !== "user" &&
          texts.some(({ role }) => role === "note" || role === "memories"));
      if (startsTurn) {
        const label = typed && labelOf(typed.text);
        turns.push({ ...(label && { label }), tokens: 0 });
      }
      for (const { role, text } of texts) {
        if (role === "setup") {
          estimates.setup += estimatedTokensOf(text.length);
        } else if (role === "memories") {
          estimates.memories += estimatedTokensOf(text.length);
        } else {
          addMessage(text.length);
        }
      }
      for (const part of content) {
        if (part.type !== "text") {
          estimates.images += estimatedTokensOf(0, 1);
        }
      }
      if (texts.some(({ role }) => role !== "setup") || hasFile) {
        previousRole = message.role;
      }
      continue;
    }

    for (const part of content) {
      switch (part.type) {
        case "text":
        case "reasoning": {
          if (roleOf(part.text) === "setup") {
            estimates.setup += estimatedTokensOf(part.text.length);
          } else {
            addMessage(part.text.length);
          }
          break;
        }
        case "tool-call": {
          calls.set(part.toolCallId, part.input);
          addMessage(part.toolName.length + JSON.stringify(part.input).length);
          break;
        }
        case "tool-result": {
          addResult(part);
          break;
        }
        case "file":
        case "reasoning-file": {
          estimates.images += estimatedTokensOf(0, 1);
          break;
        }
        default: {
          break;
        }
      }
    }
    previousRole = message.role;
  }

  return { estimates, toolResults, turns };
}

/** The tokens the agent's tool definitions take, serialized as a provider is sent them. */
async function toolDefinitionTokens(
  agent: AnyAgent,
  chatId: ChatId,
  model: AIGatewayModel.Type,
): Promise<number> {
  const tools = await agent.getTools();
  const definitions = await Promise.all(
    tools.map(async (tool) => {
      const built = await tool.aiSDKTool({ chatId, model });
      const inputSchema: unknown = await asSchema(built.inputSchema).jsonSchema;
      // Typed loosely on the agent's tool list; only its length counts here.
      const name: unknown = tool.name;
      return { description: built.description, inputSchema, name };
    }),
  );
  return definitions.length === 0
    ? 0
    : estimatedTokensOf(JSON.stringify(definitions).length);
}

/** What a call was about, from its input: the file, page, command or search it names. */
function aboutCall(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) {
    return undefined;
  }
  const field = (key: string) => {
    const value: unknown = (input as Record<string, unknown>)[key];
    return typeof value === "string" && value.trim() !== ""
      ? value.trim()
      : undefined;
  };
  const filePath = field("filePath");
  if (filePath !== undefined) {
    return path.posix.basename(filePath.replaceAll("\\", "/"));
  }
  const url = field("url");
  if (url !== undefined) {
    return pageOf(url);
  }
  const command = field("command");
  if (command !== undefined) {
    return firstLine(command);
  }
  return field("query") ?? field("name") ?? field("explanation");
}

/** A page's address without its scheme, query or trailing slash. */
function pageOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.replace(/\/$/, "");
  } catch {
    return url;
  }
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0]?.trim() ?? "";
}

function labelOf(text: string): string | undefined {
  const line = firstLine(text);
  return line === "" ? undefined : line.slice(0, MAX_LABEL_CHARACTERS);
}

/**
 * Each part rounded so they add up to `total` exactly, the remainder going
 * to the parts that lost the most to rounding.
 */
function roundedToTotal(
  parts: { kind: PartKind; tokens: number }[],
  total: number,
): { kind: PartKind; tokens: number }[] {
  const rounded = parts.map((part) => ({
    ...part,
    tokens: Math.floor(part.tokens),
  }));
  let left = total - rounded.reduce((sum, part) => sum + part.tokens, 0);
  const byRemainder = parts
    .map((part, index) => ({ index, remainder: part.tokens % 1 }))
    .toSorted((a, b) => b.remainder - a.remainder);
  for (const { index } of byRemainder) {
    if (left <= 0) {
      break;
    }
    const part = rounded[index];
    if (part !== undefined) {
      part.tokens += 1;
      left -= 1;
    }
  }
  return rounded;
}

/** The rollover in force on the session, from the mark it left. */
async function rolloverInForce(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<ContextBreakdown["rollover"]> {
  const session = await ChatReads.session({ chatId, sessionId }).unwrapOr(
    undefined,
  );
  if (session?.rolledOverAfterMessageId === undefined) {
    return undefined;
  }
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    return undefined;
  }
  const mark = history.value.messages
    .flatMap((message: SessionMessage.WithParts) => message.parts)
    .findLast((part) => part.type === "data-contextRollover");
  return mark?.type === "data-contextRollover"
    ? {
        at: mark.metadata.createdAt,
        droppedMessages: mark.data.droppedMessages,
        retainedUserMessages: mark.data.retainedUserMessages,
      }
    : undefined;
}
