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
import {
  contextLimit,
  estimatedTokensOf,
  renderedOutput,
} from "./tool-result-clearing";
import { type WorkspaceServices } from "./workspace-services";

/**
 * What the session's next request is made of, for the context ring's
 * breakdown and the Context tab: each kind of content in it, the tool
 * results and turns in it, each reply's reported size, and where the agent
 * makes room. A read: nothing is recorded, and nothing here reaches the
 * model.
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

export const ContextLimitSchema = z.object({
  reason: z.enum(["priceStep", "replyReserve", "workingLimit"]),
  replyReserve: z.number().optional(),
  tokens: z.number(),
  window: z.number().optional(),
  workingLimit: z.number().optional(),
});

/**
 * The model the next message goes to, where it is not the one the count and
 * the limit are measured against (the model that answered last), with its
 * own limit.
 */
export const NextModelSchema = z.object({
  limit: ContextLimitSchema.optional(),
  name: z.string(),
});

export const ContextBreakdownSchema = z.object({
  /**
   * Whether `inputTokens` is the parts' estimate, where no reply reported a
   * count (a provider that reports none, or a chat not yet answered).
   */
  estimated: z.boolean().optional(),
  /** The input tokens the provider last reported, which the parts add up to. */
  inputTokens: z.number(),
  /** Where the agent makes room for the model asked; absent where it never does on its own. */
  limit: ContextLimitSchema.optional(),
  /** The model that served the last reply that reported a count. */
  modelName: z.string().optional(),
  nextModel: NextModelSchema.optional(),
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
  /** Each reply that reported a count, oldest first, the newest {@link MAX_REPLIES}. */
  replies: z.array(
    z.object({
      inputTokens: z.number(),
      /** What the session did to make room just before this reply's request. */
      madeRoom: z.enum(["cleared", "summarized"]).optional(),
    }),
  ),
  /** Replies before the ones listed, which the chart leaves out. */
  repliesBefore: z.number(),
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
      /** Which result it is, to ask for its text (`contextText`). */
      callId: z.string(),
      tokens: z.number(),
      toolName: z.string(),
      /** The turn it came in, as an index into `turns`. */
      turn: z.number(),
    }),
  ),
  /** Each turn, oldest first: the person's words, the replies and calls, and the results they brought. */
  turns: z.array(
    z.object({
      /** The first line of what the person wrote; absent for a turn the app started. */
      label: z.string().optional(),
      /** For a turn the app started, the first line of the note it started with. */
      note: z.string().optional(),
      /** The words and calls in it, which the Messages part adds up. */
      tokens: z.number(),
    }),
  ),
});

export type ContextBreakdown = z.output<typeof ContextBreakdownSchema>;

/** What a piece of the request `contextText` reads. */
export const ContextTextTargetSchema = z.union([
  z.object({
    kind: z.enum(["instructions", "memories", "setup", "tools"]),
  }),
  z.object({ callId: z.string(), kind: z.literal("toolResult") }),
  z.object({ index: z.number(), kind: z.literal("turn") }),
]);

/** Replies the chart shows, the newest. */
const MAX_REPLIES = 120;

/** Characters of a piece `contextText` hands back, from its start. */
const MAX_TEXT_CHARACTERS = 200_000;

/** The notes that are the chat's memory and instructions. */
const MEMORY_NOTES = new Set([
  "data-memory",
  "data-project",
  "data-projects",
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

/** One piece of the request: what kind it is, its text, and where it sits. */
interface Piece {
  /** For a tool result, its call's id, tool and what it was about. */
  call?: { about?: string; id: string; toolName: string };
  files: number;
  kind: PartKind;
  text: string;
  /** The turn it is in, for a message, a call or a result. */
  turn?: number;
}

type Inputs = {
  agent: AnyAgent;
  chatId: ChatId;
  /**
   * The model to build the request for when `model` is not the one that
   * answered last, since a request for it would first record the switch.
   */
  fallbackModel?: AIGatewayModel.Type;
  model: AIGatewayModel.Type;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  signal: AbortSignal;
};

export async function contextBreakdown(
  inputs: Inputs,
): Promise<ContextBreakdown> {
  const { chatId, model, sessionId } = inputs;
  const { inputTokens, modelName } = await ChatReads.contextTokens({
    chatId,
    sessionId,
  }).unwrapOr({ inputTokens: 0, modelName: undefined });
  const history = await ChatReads.history({ chatId, sessionId });
  const messages = history.isOk() ? history.value.messages : [];
  const rollover = await rolloverInForce(chatId, sessionId, messages);
  const limit = contextLimit(model);
  const { replies, repliesBefore } = repliesOf(
    history.isOk() ? history.value.own : [],
  );
  const empty = {
    inputTokens,
    ...(limit && { limit }),
    ...(modelName !== undefined && { modelName }),
    replies,
    repliesBefore,
    ...(rollover && { rollover }),
    toolResults: [],
    turns: [],
  };

  const request = await requestPieces(inputs);
  if ("next" in request) {
    return { ...empty, ...(request.next && { next: request.next }) };
  }
  const { pieces, turns } = request;

  const estimates: Record<PartKind, number> = {
    images: 0,
    instructions: 0,
    memories: 0,
    messages: 0,
    setup: 0,
    toolResults: 0,
    tools: 0,
  };
  const turnTokens = turns.map(() => 0);
  for (const piece of pieces) {
    const tokens = estimatedTokensOf(piece.text.length, piece.files);
    estimates[piece.kind] += tokens;
    if (piece.kind === "messages" && piece.turn !== undefined) {
      turnTokens[piece.turn] = (turnTokens[piece.turn] ?? 0) + tokens;
    }
  }

  const estimated = CONTEXT_PART_KINDS.reduce(
    (sum, kind) => sum + estimates[kind],
    0,
  );
  const scale = inputTokens > 0 && estimated > 0 ? inputTokens / estimated : 1;
  const total = inputTokens > 0 ? inputTokens : Math.round(estimated);

  return {
    ...empty,
    ...(inputTokens === 0 && { estimated: true, inputTokens: total }),
    parts: roundedToTotal(
      CONTEXT_PART_KINDS.map((kind) => ({
        kind,
        tokens: estimates[kind] * scale,
      })),
      total,
    ),
    toolResults: pieces
      .flatMap(({ call, kind, text, turn }) =>
        kind === "toolResults" && call !== undefined
          ? [
              {
                ...(call.about !== undefined && { about: call.about }),
                callId: call.id,
                tokens: Math.round(estimatedTokensOf(text.length) * scale),
                toolName: call.toolName,
                turn: turn ?? 0,
              },
            ]
          : [],
      )
      .toSorted((a, b) => b.tokens - a.tokens),
    turns: turns.map((turn, index) => ({
      ...turn,
      tokens: Math.round((turnTokens[index] ?? 0) * scale),
    })),
  };
}

/**
 * The text the next request sends for one piece of it: the instructions, the
 * tool definitions, the context message, the memory notes, one tool result,
 * or one turn's messages, from its start. Undefined where the request cannot
 * be built read-only or holds no such piece.
 */
export async function contextText(
  inputs: Inputs & { target: z.output<typeof ContextTextTargetSchema> },
): Promise<{ text: string; truncated: boolean } | undefined> {
  const request = await requestPieces(inputs);
  if ("next" in request) {
    return undefined;
  }
  const { target } = inputs;
  const chosen = request.pieces.filter((piece) => {
    switch (target.kind) {
      case "toolResult": {
        return piece.call?.id === target.callId;
      }
      case "turn": {
        return piece.kind === "messages" && piece.turn === target.index;
      }
      case "instructions":
      case "memories":
      case "setup":
      case "tools": {
        return piece.kind === target.kind;
      }
    }
  });
  if (chosen.length === 0) {
    return undefined;
  }
  const text = chosen
    .map((piece) =>
      piece.files === 0
        ? piece.text
        : [
            piece.text,
            `[${piece.files} ${piece.files === 1 ? "image" : "images"}]`,
          ]
            .filter(Boolean)
            .join("\n"),
    )
    .join("\n\n");
  return {
    text: text.slice(0, MAX_TEXT_CHARACTERS),
    truncated: text.length > MAX_TEXT_CHARACTERS,
  };
}

/**
 * The next request built read-only and cut into pieces, with its turns; or
 * what it would record first, when it cannot be built without recording.
 */
async function requestPieces({
  agent,
  chatId,
  fallbackModel,
  model,
  services,
  sessionId,
  signal,
}: Inputs): Promise<
  | { next: "clearing" | "rollover" | undefined }
  | { pieces: Piece[]; turns: { label?: string; note?: string }[] }
> {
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
      services,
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
      next: what === "rollover" || what === "clearing" ? what : undefined,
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

  const { pieces, turns } = piecesOf(messages, roleOf);
  pieces.push({
    files: 0,
    kind: "tools",
    text: await toolDefinitions(agent, chatId, model),
  });
  return { pieces, turns };
}

/** The request cut into pieces by kind, and its turns, in order. */
function piecesOf(
  messages: readonly ModelMessage[],
  roleOf: (text: string) => TextRole,
): { pieces: Piece[]; turns: { label?: string; note?: string }[] } {
  const pieces: Piece[] = [];
  const turns: { label?: string; note?: string }[] = [];
  const calls = new Map<string, unknown>();
  let previousRole: ModelMessage["role"] | undefined;

  const currentTurn = () => {
    if (turns.length === 0) {
      turns.push({});
    }
    return turns.length - 1;
  };
  const addMessage = (text: string) => {
    pieces.push({ files: 0, kind: "messages", text, turn: currentTurn() });
  };
  const addResult = (
    part: Extract<
      Extract<ModelMessage, { role: "tool" }>["content"][number],
      { type: "tool-result" }
    >,
  ) => {
    const { files, text } = renderedOutput(part.output);
    const about = aboutCall(calls.get(part.toolCallId));
    const turn = currentTurn();
    pieces.push({
      call: {
        ...(about !== undefined && { about }),
        id: part.toolCallId,
        toolName: part.toolName,
      },
      files: 0,
      kind: "toolResults",
      text,
      turn,
    });
    if (files > 0) {
      pieces.push({ files, kind: "images", text: "", turn });
    }
  };

  for (const message of messages) {
    if (message.role === "system") {
      pieces.push({ files: 0, kind: "instructions", text: message.content });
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
        const note =
          label === undefined
            ? texts
                .filter(({ role }) => role === "note")
                .map(({ text }) => labelOf(withoutTags(text)))
                .find((line) => line !== undefined)
            : undefined;
        turns.push(label ? { label } : note ? { note } : {});
      }
      for (const { role, text } of texts) {
        if (role === "setup" || role === "memories") {
          pieces.push({ files: 0, kind: role, text });
        } else {
          addMessage(text);
        }
      }
      for (const part of content) {
        if (part.type !== "text") {
          pieces.push({
            files: 1,
            kind: "images",
            text: "",
            turn: currentTurn(),
          });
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
            pieces.push({ files: 0, kind: "setup", text: part.text });
          } else {
            addMessage(part.text);
          }
          break;
        }
        case "tool-call": {
          calls.set(part.toolCallId, part.input);
          addMessage(`${part.toolName} ${JSON.stringify(part.input)}`);
          break;
        }
        case "tool-result": {
          addResult(part);
          break;
        }
        case "file":
        case "reasoning-file": {
          pieces.push({
            files: 1,
            kind: "images",
            text: "",
            turn: currentTurn(),
          });
          break;
        }
        case "custom":
        case "image":
        case "tool-approval-request": {
          break;
        }
      }
    }
    previousRole = message.role;
  }

  return { pieces, turns };
}

/** The agent's tool definitions, serialized as a provider is sent them. */
async function toolDefinitions(
  agent: AnyAgent,
  chatId: ChatId,
  model: AIGatewayModel.Type,
): Promise<string> {
  const tools = await agent.getTools();
  const definitions = await Promise.all(
    tools.map(async (tool) => {
      const built = await tool.aiSDKTool({ chatId, model });
      const inputSchema: unknown = await asSchema(built.inputSchema).jsonSchema;
      // Typed loosely on the agent's tool list.
      const name: unknown = tool.name;
      return { description: built.description, inputSchema, name };
    }),
  );
  return definitions.length === 0 ? "" : JSON.stringify(definitions, null, 2);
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

/** Text with the lines that are only a tag (`<instrument-system-note>`) left out. */
function withoutTags(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s*<\/?[\w-]+>\s*$/.test(line))
    .join("\n");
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

/**
 * Each reply of the session's own that reported a count, as the ring read
 * it then, with where room was made before it: a summary (a rollover's
 * mark) or a clearing, each recorded on the message the next request
 * followed.
 */
function repliesOf(own: readonly SessionMessage.WithParts[]): {
  replies: ContextBreakdown["replies"];
  repliesBefore: number;
} {
  const replies: ContextBreakdown["replies"] = [];
  let madeRoom: "cleared" | "summarized" | undefined;
  for (const message of own) {
    if (
      message.role === "assistant" &&
      Number.isFinite(message.metadata.usage?.inputTokens) &&
      (message.metadata.usage?.inputTokens ?? 0) > 0
    ) {
      replies.push({
        inputTokens: message.metadata.usage?.inputTokens ?? 0,
        ...(madeRoom && { madeRoom }),
      });
      madeRoom = undefined;
    }
    for (const part of message.parts) {
      if (part.type === "data-contextRollover") {
        madeRoom = "summarized";
      } else if (part.type === "data-toolResultsCleared" && !madeRoom) {
        madeRoom = "cleared";
      }
    }
  }
  const repliesBefore = Math.max(0, replies.length - MAX_REPLIES);
  return { replies: replies.slice(repliesBefore), repliesBefore };
}

/** The rollover in force on the session, from the mark it left. */
async function rolloverInForce(
  chatId: ChatId,
  sessionId: StoreId.Session,
  messages: readonly SessionMessage.WithParts[],
): Promise<ContextBreakdown["rollover"]> {
  const session = await ChatReads.session({ chatId, sessionId }).unwrapOr(
    undefined,
  );
  if (session?.rolledOverAfterMessageId === undefined) {
    return undefined;
  }
  const mark = messages
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "data-contextRollover");
  return mark?.type === "data-contextRollover"
    ? {
        at: mark.metadata.createdAt,
        droppedMessages: mark.data.droppedMessages,
        retainedUserMessages: mark.data.retainedUserMessages,
      }
    : undefined;
}
