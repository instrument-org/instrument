import { type ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { type AnyAgent } from "../agents/types";
import { ChatIdSchema, type ChatId } from "../schemas/chat-id";
import { RelativePathSchema } from "../schemas/paths";
import { type Session } from "../schemas/session";
import { SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import { isToolPart } from "./is-tool-part";
import { rolloverWindowDecision } from "./apply-context-rollover";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import { usableContextTokens } from "./context-budget";
import { effectiveContextLength } from "./effective-context-length";
import { modelWindow } from "./model-window";
import { prepareModelMessages } from "./prepare-model-messages";
import { createRandom } from "./records/seeded-random";
import { SESSION_CONTEXT_VERSION } from "./session-baseline";
import { createMockServices } from "../test/helpers/mock-services";

/**
 * Random conversations driven through the real `prepareModelMessages` and
 * the chat's real records, with the request and what is stored checked
 * after every call. A rollover runs only in long chats, so a sequence no
 * one wrote by hand is where its bugs hide. A failure names its seed and
 * shrinks to the fewest operations that still break the same invariant.
 */

/** A one-pixel PNG, as `read_file` returns an image. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const SEEING = ["inputText", "outputText", "tools", "inputImage"] as const;

const MODELS = {
  // 800 usable tokens: room is made at 680, exhausted at 800.
  small: createMockAIGatewayModel({
    canonicalId: "small-model-id",
    contextLength: 1000,
    features: [...SEEING],
  }),
  // A window the small one's boundary lifts under.
  roomy: createMockAIGatewayModel({
    canonicalId: "roomy-model-id",
    contextLength: 100_000,
    features: [...SEEING],
  }),
  // Room to spare and a price step at 1,000 prompt tokens, where a summary is due.
  stepped: {
    ...createMockAIGatewayModel({
      canonicalId: "stepped-model-id",
      contextLength: 1_000_000,
      features: [...SEEING],
    }),
    pricing: { higherPriceFromPromptTokens: 1000, input: 0.1, output: 0.5 },
  },
};
type ModelKey = keyof typeof MODELS;

/** The prompt size a model's thresholds are measured against. */
const MEASURE: Record<ModelKey, number> = {
  roomy: usableContextTokens(100_000) ?? 0,
  small: usableContextTokens(1000) ?? 0,
  stepped: 1000,
};

/** Fractions of the measure a step reports: room to spare, where room is made, exhausted. */
const LOADS = [0.2, 0.6, 0.88, 0.95, 1.05, 1.5] as const;

/** Characters past the 40,000 a rollover carries of the person's words. */
const HUGE_USER_CHARACTERS = 50_000;

type ToolKind =
  | "bigText"
  | "error"
  | "image"
  | "pending"
  | "screenshot"
  | "sent"
  | "text";

type SummarizeKind = "absent" | "none" | "ok" | "throws";

type Op =
  /** The person starts a turn, maybe pasting a lot or attaching a picture. */
  | {
      attach: boolean;
      chars: number;
      /** Whether it carries the workspace's instructions, new each time. */
      instructed: boolean;
      kind: "user";
    }
  /** A task finishing, which starts a turn with nothing of what stands on it. */
  | { kind: "wake" }
  /** The person writes while the turn runs, saved between two steps. */
  | { chars: number; kind: "steer" }
  /** One step of the model, reporting `load` of its measure as input tokens. */
  | { kind: "step"; load: number; text: boolean; tools: ToolKind[] }
  /** A reply that failed: refused for size (no usage) or another API error. */
  | { kind: "fail"; overflow: boolean }
  | { kind: "switch"; model: ModelKey }
  /** A task forked from the chat at its newest message, as `task new` does. */
  | { kind: "fork" }
  | { kind: "focus"; on: "chat" | "task" }
  /** The request for the focused session's next step, twice when asked. */
  | { kind: "prepare"; summarize: SummarizeKind; twice: boolean };

type Rng = ReturnType<typeof createRandom>;

function generate(seed: number): Op[] {
  const random = createRandom(seed);
  const ops: Op[] = [
    { attach: false, chars: 40, instructed: true, kind: "user" },
    prepareOp(random),
  ];
  const length = random.int(12, 44);
  let forked = false;
  while (ops.length < length) {
    const roll = random.int(0, 99);
    let op: Op;
    if (roll < 45) {
      op = {
        kind: "step",
        load: random.pick(LOADS),
        text: random.chance(0.4),
        tools: Array.from({ length: random.pick([0, 1, 1, 1, 2, 3]) }, () =>
          random.pick<ToolKind>([
            "text",
            "text",
            "bigText",
            "image",
            "screenshot",
            "error",
            "pending",
            "sent",
          ]),
        ),
      };
    } else if (roll < 57) {
      op = {
        attach: random.chance(0.3),
        chars: random.chance(0.2) ? HUGE_USER_CHARACTERS : random.int(10, 400),
        instructed: random.chance(0.5),
        kind: "user",
      };
    } else if (roll < 66) {
      op = {
        chars: random.chance(0.1) ? HUGE_USER_CHARACTERS : random.int(10, 200),
        kind: "steer",
      };
    } else if (roll < 70) {
      op = { kind: "wake" };
    } else if (roll < 76) {
      op = { kind: "fail", overflow: random.chance(0.6) };
    } else if (roll < 84) {
      op = {
        kind: "switch",
        model: random.pick<ModelKey>(["small", "roomy", "stepped"]),
      };
    } else if (roll < 89 && !forked) {
      forked = true;
      op = { kind: "fork" };
    } else if (roll < 94 && forked) {
      op = { kind: "focus", on: random.pick(["chat", "task"] as const) };
    } else {
      op = prepareOp(random);
    }
    ops.push(op);
    if (op.kind !== "prepare" && random.chance(0.75)) {
      ops.push(prepareOp(random));
    }
  }
  return ops;
}

function prepareOp(random: Rng): Op {
  return {
    kind: "prepare",
    summarize: random.pick<SummarizeKind>([
      "ok",
      "ok",
      "none",
      "throws",
      "absent",
    ]),
    twice: random.chance(0.35),
  };
}

/** An invariant that did not hold, and where. */
interface Broken {
  detail: string;
  invariant: Invariant;
  op: number;
}

const INVARIANTS = [
  /** A clearing or summary acts once on one reported count. */
  "acts-once-per-count",
  /** A rollover's boundary names a message the session has. */
  "boundary-in-history",
  /** A new boundary is newer than the one it replaces. */
  "boundary-moves-forward",
  /** The notice claims a carried step exactly when the boundary's results are sent. */
  "carried-step-notice",
  /** Two calls with nothing new between them send the same bytes. */
  "deterministic",
  /** Every file and image part carries its bytes or a URL. */
  "media-has-data",
  /** The newest step's results are sent when only the person's words and failed replies follow it. */
  "newest-step-results",
  /** The person's newest message is in the request. */
  "newest-user-text",
  /** No message, and no text part, is empty. */
  "no-empty-content",
  /** A rollover needs an assistant message since the last one. */
  "no-repeat-rollover",
  /** The call returns ok. */
  "prepare-ok",
  /** A rollover drops something the request sent, not only failed replies. */
  "rollover-drops-only-failed-replies",
  /** The conversation a rollover sends is smaller than the one it replaces. */
  "rollover-shrinks",
  /** The newest instructions the session was given are in the request, whichever message had them. */
  "standing-instructions",
  /** System messages come first. */
  "system-first",
  /** What was sent to the person mid-turn is in a request once at most. */
  "sent-words-once",
  /** Every call has one result after it, before the next model turn. */
  "tool-pairing",
] as const;
type Invariant = (typeof INVARIANTS)[number];

/**
 * Invariants a known bug breaks, each with where it is written up. The sweep
 * leaves them out so it passes; a minimal case for each below shows the bug.
 */
const KNOWN_BROKEN = new Set<Invariant>([]);

/** The marker a user message `n` opens with, found wherever its text is sent. */
const userMarker = (n: number) => `<<U${n.toString()}>>`;

/** The marker the workspace's instructions given with message `n` hold. */
const instructionsMarker = (n: number) => `<<I${n.toString()}>>`;

/** What `send_to_user` call `n` said. */
const sentText = (n: number) => `<<S${n.toString()}>> here it is`;

function userText(n: number, chars: number): string {
  const head = `${userMarker(n)} please `;
  return `${head}${"lorem ipsum ".repeat(Math.ceil(chars / 12)).slice(0, Math.max(0, chars - head.length))}`;
}

/** Every text a request carries, whichever role and shape holds it. */
function modelTexts(messages: readonly ModelMessage[]): string[] {
  return messages.flatMap((message) =>
    typeof message.content === "string"
      ? [message.content]
      : message.content.flatMap((part) => {
          if (part.type === "text") {
            return [part.text];
          }
          if (part.type === "tool-result") {
            if (
              part.output.type === "text" ||
              part.output.type === "error-text"
            ) {
              return [part.output.value];
            }
            if (part.output.type === "content") {
              return part.output.value.flatMap((item) =>
                item.type === "text" ? [item.text] : [],
              );
            }
          }
          return [];
        }),
  );
}

function isBytes(value: unknown): boolean {
  return (
    (typeof value === "string" && value.length > 0) ||
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer ||
    value instanceof URL
  );
}

/**
 * A file part's payload, bare or tagged (`{ type: "data", data }`,
 * `{ type: "url", url }`), holding something to send.
 */
function hasPayload(payload: unknown): boolean {
  if (
    typeof payload === "object" &&
    payload !== null &&
    !(payload instanceof Uint8Array) &&
    !(payload instanceof ArrayBuffer) &&
    !(payload instanceof URL) &&
    "type" in payload
  ) {
    if (payload.type === "data" && "data" in payload) {
      return isBytes(payload.data);
    }
    if (payload.type === "url" && "url" in payload) {
      return isBytes(payload.url);
    }
    return true;
  }
  return isBytes(payload);
}

/** Media parts in a request whose payload is missing, described. */
function mediaWithoutData(messages: readonly ModelMessage[]): string[] {
  const missing: string[] = [];
  messages.forEach((message, index) => {
    if (typeof message.content === "string") {
      return;
    }
    const where = `message ${index.toString()} (${message.role})`;
    for (const part of message.content) {
      if (part.type === "file" && !hasPayload(part.data)) {
        missing.push(`${where}: file part`);
      }
      if (part.type === "image" && !hasPayload(part.image)) {
        missing.push(`${where}: image part`);
      }
      if (part.type === "tool-result" && part.output.type === "content") {
        for (const item of part.output.value) {
          if (item.type === "file" && !hasPayload(item.data)) {
            missing.push(`${where}: tool-result file`);
          }
          if (
            (item.type === "file-data" || item.type === "image-data") &&
            !isBytes(item.data)
          ) {
            missing.push(`${where}: tool-result ${item.type}`);
          }
        }
      }
    }
  });
  return missing;
}

/**
 * Every call with exactly one result after it and before the next model
 * turn, and no result without its call.
 */
function pairingProblems(messages: readonly ModelMessage[]): string[] {
  const problems: string[] = [];
  const open = new Map<string, number>();
  const answered = new Set<string>();
  messages.forEach((message, index) => {
    if (typeof message.content === "string") {
      return;
    }
    if (message.role === "assistant") {
      for (const id of open.keys()) {
        problems.push(
          `call ${id} has no result before message ${index.toString()}`,
        );
      }
      open.clear();
    }
    for (const part of message.content) {
      if (part.type === "tool-call") {
        if (open.has(part.toolCallId) || answered.has(part.toolCallId)) {
          problems.push(`call ${part.toolCallId} made twice`);
        }
        open.set(part.toolCallId, index);
      }
      if (part.type === "tool-result") {
        if (!open.has(part.toolCallId)) {
          problems.push(`result ${part.toolCallId} without its call`);
        }
        open.delete(part.toolCallId);
        answered.add(part.toolCallId);
      }
    }
  });
  for (const id of open.keys()) {
    problems.push(`call ${id} has no result`);
  }
  return problems;
}

function resultIds(messages: readonly ModelMessage[]): Set<string> {
  return new Set(
    messages.flatMap((message) =>
      typeof message.content === "string"
        ? []
        : message.content.flatMap((part) =>
            part.type === "tool-result" ? [part.toolCallId] : [],
          ),
    ),
  );
}

/** A session the driver writes to, with what it has seen of it. */
interface Track {
  /** The newest reported count when a clearing was last recorded. */
  countAtClearing: StoreId.Message | undefined;
  /** Assistant messages in its history at its last rollover. */
  assistantsAtRollover: number | undefined;
  id: StoreId.Session;
  model: ModelKey;
}

class Driver {
  readonly chatId: ChatId;
  readonly chat: Track;
  task: Track | undefined;
  focus: Track;
  next = 0;
  stepCount = 0;
  readonly broken: Broken[] = [];
  /** Every invariant found broken, checked or not. */
  violations = 0;
  readonly agent: AnyAgent;
  readonly check: ReadonlySet<Invariant>;

  constructor(name: string, check: ReadonlySet<Invariant>) {
    this.check = check;
    this.chatId = createMockChatConfig(ChatIdSchema.parse(name), {
      model: MODELS.small,
    }).chatId;
    this.chat = {
      assistantsAtRollover: undefined,
      countAtClearing: undefined,
      id: StoreId.newSessionId(),
      model: "small",
    };
    this.focus = this.chat;
    const contextMessage = (sessionId: StoreId.Session) => {
      const id = StoreId.newMessageId();
      const createdAt = new Date();
      return {
        id,
        metadata: {
          agentName: "main",
          contextVersion: SESSION_CONTEXT_VERSION,
          createdAt,
          realRole: "system" as const,
          sessionId,
        },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId: id,
              sessionId,
            },
            text: "You are a helpful agent.",
            type: "text" as const,
          },
        ],
        role: "session-context" as const,
      };
    };
    this.agent = {
      agentTools: {},
      getMessages: ({ sessionId }) =>
        Promise.resolve([contextMessage(sessionId)]),
      getTools: () => Promise.resolve([]),
      name: "instrument",
      onFinish: () => Promise.resolve(),
      onJoin: () => Promise.resolve(),
      onStart: () => Promise.resolve(),
      shouldContinue: () => Promise.resolve(true),
      systemPrompt: () => "You are a helpful agent.",
    };
  }

  async start() {
    (
      await ChatWrites.startSession(this.chatId, {
        createdAt: new Date(),
        id: this.chat.id,
      })
    )._unsafeUnwrap();
  }

  meta(messageId: StoreId.Message) {
    return {
      createdAt: new Date(),
      id: StoreId.newPartId(),
      messageId,
      sessionId: this.focus.id,
    };
  }

  async save(message: SessionMessage.WithParts) {
    (
      await ChatWrites.saveMessageWithParts(message, this.chatId)
    )._unsafeUnwrap();
  }

  async history(track: Track) {
    return (
      await ChatReads.history({ chatId: this.chatId, sessionId: track.id })
    )
      ._unsafeUnwrap()
      .messages.filter((message) => message.role !== "session-context");
  }

  async session(track: Track): Promise<Session.Type> {
    return (
      await ChatReads.session({ chatId: this.chatId, sessionId: track.id })
    )._unsafeUnwrap();
  }

  fail(op: number, invariant: Invariant, detail: string) {
    this.violations += 1;
    if (this.check.has(invariant)) {
      this.broken.push({ detail, invariant, op });
    }
  }

  toolPart(
    kind: ToolKind,
    messageId: StoreId.Message,
  ): SessionMessagePart.Type {
    this.next += 1;
    const toolCallId = StoreId.ToolCallSchema.parse(
      `call_${this.next.toString()}`,
    );
    const metadata = { ...this.meta(messageId), endedAt: new Date() };
    const read = (content: string) =>
      SessionMessagePart.coerce({
        input: { filePath: "./notes.txt" },
        metadata,
        output: {
          content,
          displayedLines: 1,
          filePath: RelativePathSchema.parse("./notes.txt"),
          hasMoreLines: false,
          modifiedAt: 1_234_567_890,
          offset: 1,
          state: "exists",
          totalLines: 1,
          truncatedByBytes: false,
        },
        state: "output-available",
        toolCallId,
        type: "tool-read_file",
      });
    switch (kind) {
      case "text": {
        return read(`notes ${this.next.toString()} `.repeat(20));
      }
      case "bigText": {
        return read("x".repeat(60_000));
      }
      case "image": {
        return SessionMessagePart.coerce({
          input: { filePath: "./chart.png" },
          metadata,
          output: {
            base64Data: PNG,
            filePath: "./chart.png",
            mimeType: "image/png",
            modifiedAt: 1_234_567_890,
            state: "image",
          },
          state: "output-available",
          toolCallId,
          type: "tool-read_file",
        });
      }
      case "screenshot": {
        return SessionMessagePart.coerce({
          input: { command: "agent-browser screenshot" },
          metadata,
          output: {
            command: "agent-browser screenshot",
            commands: ["agent-browser"],
            durationMs: 300,
            exitCode: 0,
            output: "✓ Screenshot saved to screenshots/shot.png\n",
            screenshot: {
              base64Data: PNG,
              height: 1,
              mimeType: "image/png",
              viewHeight: 1,
              viewWidth: 1,
              width: 1,
            },
          },
          state: "output-available",
          toolCallId,
          type: "tool-bash",
        });
      }
      case "sent": {
        return SessionMessagePart.coerce({
          input: { message: sentText(this.next) },
          metadata,
          output: { sent: true },
          state: "output-available",
          toolCallId,
          type: "tool-send_to_user",
        });
      }
      case "error": {
        return SessionMessagePart.coerce({
          errorText: "File not found",
          input: { filePath: "./missing.txt" },
          metadata,
          state: "output-error",
          toolCallId,
          type: "tool-read_file",
        });
      }
      case "pending": {
        return SessionMessagePart.coerce({
          input: { filePath: "./slow.txt" },
          metadata: this.meta(messageId),
          state: "input-available",
          toolCallId,
          type: "tool-read_file",
        });
      }
    }
  }

  async wake() {
    const id = StoreId.newMessageId();
    await this.save({
      id,
      metadata: { createdAt: new Date(), sessionId: this.focus.id },
      parts: [
        {
          data: {
            events: [
              {
                sessionId: StoreId.newSessionId(),
                status: "done",
                title: "Prices",
              },
            ],
          },
          metadata: this.meta(id),
          type: "data-taskEvent",
        },
      ],
      role: "user",
    });
  }

  async user(chars: number, attach: boolean, instructed: boolean) {
    this.next += 1;
    const id = StoreId.newMessageId();
    await this.save({
      id,
      metadata: { createdAt: new Date(), sessionId: this.focus.id },
      parts: [
        {
          metadata: this.meta(id),
          state: "done",
          text: userText(this.next, chars),
          type: "text",
        },
        ...(attach
          ? [
              {
                mediaType: "image/png",
                metadata: this.meta(id),
                type: "file" as const,
                url: `data:image/png;base64,${PNG}`,
              },
            ]
          : []),
        ...(instructed
          ? [
              {
                data: {
                  file: "/AGENTS.md",
                  instructions: instructionsMarker(this.next),
                },
                metadata: this.meta(id),
                type: "data-workspaceInstructions" as const,
              },
            ]
          : []),
      ],
      role: "user",
    });
  }

  async step({ load, text, tools }: Extract<Op, { kind: "step" }>) {
    const model = MODELS[this.focus.model];
    const id = StoreId.newMessageId();
    const inputTokens = Math.round(load * MEASURE[this.focus.model]);
    this.stepCount += 1;
    this.next += 1;
    await this.save({
      id,
      metadata: {
        createdAt: new Date(),
        finishReason: tools.length > 0 ? "tool-calls" : "stop",
        modelId: model.canonicalId,
        providerId: "mock-provider-id",
        sessionId: this.focus.id,
        usage: {
          inputTokenDetails: {
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            noCacheTokens: inputTokens,
          },
          inputTokens,
          outputTokenDetails: { reasoningTokens: 0, textTokens: 10 },
          outputTokens: 10,
          totalTokens: inputTokens + 10,
        },
      },
      parts: [
        {
          metadata: { ...this.meta(id), stepCount: this.stepCount },
          type: "step-start",
        },
        ...(text || tools.length === 0
          ? [
              {
                metadata: this.meta(id),
                state: "done" as const,
                text: `A${this.next.toString()}`,
                type: "text" as const,
              },
            ]
          : []),
        ...tools.flatMap((kind) => {
          const call = this.toolPart(kind, id);
          return kind === "sent"
            ? [
                call,
                {
                  metadata: { ...this.meta(id), sentBy: call.metadata.id },
                  state: "done" as const,
                  text: sentText(this.next),
                  type: "text" as const,
                },
              ]
            : [call];
        }),
      ],
      role: "assistant",
    });
  }

  async failed(overflow: boolean) {
    const id = StoreId.newMessageId();
    await this.save({
      id,
      metadata: {
        createdAt: new Date(),
        error: {
          ...(overflow && { classification: "context-overflow" as const }),
          kind: "api-call",
          message: overflow ? "prompt is too long" : "Overloaded",
          name: "AI_APICallError",
          url: "https://example.test/v1/messages",
        },
        finishReason: "error",
        modelId: MODELS[this.focus.model].canonicalId,
        providerId: "mock-provider-id",
        sessionId: this.focus.id,
      },
      parts: overflow
        ? []
        : [
            {
              metadata: this.meta(id),
              state: "done",
              text: "half a sen",
              type: "text",
            },
          ],
      role: "assistant",
    });
  }

  async fork() {
    const newest = (await this.history(this.chat)).at(-1);
    if (newest === undefined || this.task !== undefined) {
      return;
    }
    const chatSession = await this.session(this.chat);
    const id = StoreId.newSessionId();
    (
      await ChatWrites.startSession(
        this.chatId,
        {
          createdAt: new Date(),
          forkedAt: newest.id,
          id,
          parent: this.chat.id,
          startedAs: "Task",
        },
        chatSession.rolledOverAfterMessageId && {
          rollover: {
            after: chatSession.rolledOverAfterMessageId,
            usableTokens: chatSession.rolledOverUnderUsableTokens,
            windows: chatSession.rolloverWindows,
          },
        },
      )
    )._unsafeUnwrap();
    this.task = {
      assistantsAtRollover: undefined,
      countAtClearing: undefined,
      id,
      model: this.chat.model,
    };
    this.focus = this.task;
    // The assignment, as the task's own first turn.
    await this.user(80, false, false);
  }

  /** The conversation a window sends, rendered as the request renders it. */
  async renderedSize(messages: SessionMessage.WithParts[]): Promise<number> {
    const withBytes = (
      await ChatReads.withBytes({ chatId: this.chatId, messages })
    )._unsafeUnwrap();
    return JSON.stringify(
      await SessionMessage.toModelMessages(withBytes, TOOLS_FOR_MODEL_OUTPUT),
    ).length;
  }

  async call(summarize: SummarizeKind) {
    const model = MODELS[this.focus.model];
    let summarized = false;
    const result = await prepareModelMessages({
      agent: this.agent,
      chatId: this.chatId,
      model,
      services: createMockServices(),
      sessionId: this.focus.id,
      signal: AbortSignal.timeout(30_000),
      summarize:
        summarize === "absent"
          ? undefined
          : () => {
              summarized = true;
              if (summarize === "throws") {
                return Promise.reject(new SummaryFailed());
              }
              return Promise.resolve(
                summarize === "ok"
                  ? { summary: `Summary ${this.next.toString()}`, usage: {} }
                  : undefined,
              );
            },
    }).then(
      (value) => ({ value }),
      (error: unknown) => ({ thrown: error }),
    );
    return { result, summarized };
  }

  /**
   * Checks a clearing or a summary acts once on one reported count: what a
   * clearing frees is measured by the next step's count, and until then the
   * count the clearing answered says nothing new.
   */
  actsOncePerCount(
    op: number,
    track: Track,
    history: readonly SessionMessage.WithParts[],
    clearingsBefore: number,
    summarized: boolean,
  ) {
    const counted = history.findLast(
      (message) =>
        message.role === "assistant" &&
        message.metadata.usage?.inputTokens !== undefined,
    )?.id;
    const cleared = clearings(history) > clearingsBefore;
    if (cleared) {
      COVERAGE.clearings += 1;
    }
    if (
      counted !== undefined &&
      track.countAtClearing === counted &&
      (cleared || summarized)
    ) {
      this.fail(
        op,
        "acts-once-per-count",
        `${cleared ? "cleared again" : "asked for a summary"} on the count a clearing already answered`,
      );
    }
    if (cleared) {
      track.countAtClearing = counted;
    }
  }

  async prepare(
    op: number,
    { summarize, twice }: Extract<Op, { kind: "prepare" }>,
  ) {
    const track = this.focus;
    const before = await this.session(track);
    const clearingsBefore = clearings(await this.history(track));

    const first = await this.call(summarize);
    if ("thrown" in first.result) {
      // A summary request that throws is the one way the call rejects; the
      // turn's own request ends as a failed reply (`llm-request.ts`).
      if (!(first.result.thrown instanceof SummaryFailed)) {
        this.fail(op, "prepare-ok", `threw ${String(first.result.thrown)}`);
      }
      return;
    }
    if (first.result.value.isErr()) {
      this.fail(op, "prepare-ok", `err ${String(first.result.value.error)}`);
      return;
    }
    const messages = first.result.value.value;
    const history = await this.history(track);
    const after = await this.session(track);
    COVERAGE.requests += 1;
    if (track === this.task) {
      COVERAGE.taskRequests += 1;
    }

    this.checkRequest(op, messages, history, after);
    this.actsOncePerCount(
      op,
      track,
      history,
      clearingsBefore,
      first.summarized,
    );

    // A rollover recorded by this call.
    if (after.rolledOverAfterMessageId !== before.rolledOverAfterMessageId) {
      COVERAGE.rollovers += 1;
      await this.checkRollover(op, track, history, before, after);
    }

    if (twice) {
      const again = await this.call(summarize);
      const broken = this.violations;
      this.actsOncePerCount(
        op,
        track,
        await this.history(track),
        clearings(history),
        again.summarized,
      );
      const same =
        "value" in again.result &&
        again.result.value.isOk() &&
        JSON.stringify(again.result.value.value) === JSON.stringify(messages);
      // A second call that acted again on the same count differs for that
      // reason, which is reported above.
      if (!same && this.violations === broken) {
        this.fail(
          op,
          "deterministic",
          "value" in again.result && again.result.value.isOk()
            ? firstDifference(messages, again.result.value.value)
            : "the second call failed",
        );
      }
    }
  }

  async checkRollover(
    op: number,
    track: Track,
    history: SessionMessage.WithParts[],
    before: Session.Type,
    after: Session.Type,
  ) {
    const model = MODELS[track.model];
    const boundary = after.rolledOverAfterMessageId;
    const assistants = history.filter(
      (message) => message.role === "assistant",
    ).length;
    if (
      boundary === undefined ||
      !history.some((message) => message.id === boundary)
    ) {
      this.fail(
        op,
        "boundary-in-history",
        `boundary ${String(boundary)} is not in the session's history`,
      );
    }
    if (
      boundary !== undefined &&
      before.rolledOverAfterMessageId !== undefined &&
      boundary <= before.rolledOverAfterMessageId
    ) {
      this.fail(
        op,
        "boundary-moves-forward",
        `${boundary} after ${before.rolledOverAfterMessageId}`,
      );
    }
    if (
      track.assistantsAtRollover !== undefined &&
      assistants <= track.assistantsAtRollover
    ) {
      this.fail(
        op,
        "no-repeat-rollover",
        `rolled over again with ${assistants.toString()} assistant messages, as at the last one`,
      );
    }
    track.assistantsAtRollover = assistants;

    // What this call would have sent without the new boundary, measured the
    // same way as what it sends with it.
    const usable = usableContextTokens(effectiveContextLength(model));
    const verdict =
      before.rolledOverAfterMessageId === undefined
        ? undefined
        : (before.rolloverWindows?.[model.canonicalId] ??
          rolloverWindowDecision({
            rolledOverUnderUsableTokens: before.rolledOverUnderUsableTokens,
            usable,
          }));
    const was = modelWindow({
      messages: history,
      model: model.canonicalId,
      session: {
        rolledOverAfterMessageId: before.rolledOverAfterMessageId,
        rolloverWindows: verdict && { [model.canonicalId]: verdict },
      },
    }).messages;
    const now = modelWindow({
      messages: history,
      model: model.canonicalId,
      session: after,
    }).messages;
    const [wasSize, nowSize] = [
      await this.renderedSize(was),
      await this.renderedSize(now),
    ];
    if (nowSize >= wasSize) {
      const dropped = was.filter(
        (message) => !now.some((kept) => kept.id === message.id),
      );
      this.fail(
        op,
        dropped.every(
          (message) =>
            message.role === "assistant" &&
            message.metadata.error !== undefined,
        )
          ? "rollover-drops-only-failed-replies"
          : "rollover-shrinks",
        `${nowSize.toString()} bytes after, ${wasSize.toString()} before`,
      );
    }
  }

  checkRequest(
    op: number,
    messages: ModelMessage[],
    history: SessionMessage.WithParts[],
    session: Session.Type,
  ) {
    const firstOther = messages.findIndex(
      (message) => message.role !== "system",
    );
    if (
      messages.slice(firstOther).some((message) => message.role === "system")
    ) {
      this.fail(
        op,
        "system-first",
        "a system message after the conversation began",
      );
    }

    // The call's input and the text part saved from it are the same words.
    const request = JSON.stringify(messages);
    for (const part of history.flatMap((message) => message.parts)) {
      if (part.type === "text" && part.metadata.sentBy !== undefined) {
        const times = request.split(part.text).length - 1;
        if (times > 1) {
          this.fail(op, "sent-words-once", `${part.text} ${times.toString()}x`);
        }
      }
    }

    const empty = messages.flatMap((message, index) =>
      message.content.length === 0 ||
      (typeof message.content !== "string" &&
        message.content.some(
          (part) => part.type === "text" && part.text.length === 0,
        ))
        ? [`message ${index.toString()} (${message.role})`]
        : [],
    );
    if (empty.length > 0) {
      this.fail(op, "no-empty-content", empty.join(", "));
    }

    const pairing = pairingProblems(messages);
    if (pairing.length > 0) {
      this.fail(op, "tool-pairing", pairing.join("; "));
    }

    const media = mediaWithoutData(messages);
    if (media.length > 0) {
      this.fail(op, "media-has-data", media.join("; "));
    }

    const texts = modelTexts(messages);
    const joined = texts.join("\n");
    const sentResults = resultIds(messages);

    const newestUser = history.findLast(
      (message) =>
        message.role === "user" &&
        message.parts.some((part) => part.type === "text"),
    );
    const marker = newestUser?.parts
      .flatMap((part) =>
        part.type === "text" ? [/<<U\d+>>/.exec(part.text)?.[0]] : [],
      )
      .find((found) => found !== undefined);
    if (marker !== undefined && !joined.includes(marker)) {
      this.fail(op, "newest-user-text", `${marker} is not in the request`);
    }

    const instructions = history
      .flatMap((message) => message.parts)
      .findLast((part) => part.type === "data-workspaceInstructions")
      ?.data.instructions;
    if (instructions !== undefined && !joined.includes(instructions)) {
      this.fail(
        op,
        "standing-instructions",
        `${instructions} is not in the request`,
      );
    }

    const notice = texts.find((text) =>
      text.includes("continued in a fresh window"),
    );
    if (notice !== undefined) {
      // The boundary's step, or for a boundary at the person's messages or at
      // a reply that failed the step just before them.
      const at = history.findIndex(
        (message) => message.id === session.rolledOverAfterMessageId,
      );
      const before = history
        .slice(0, at + 1)
        .filter((message) => !failedBeforeAResult(message))
        .reverse();
      const boundary = before
        .slice(
          0,
          before.findIndex((message) => message.role !== "user") + 1 ||
            undefined,
        )
        .find((message) => message.role === "assistant");
      const boundaryResultSent =
        boundary?.parts.some(
          (part) => isToolPart(part) && sentResults.has(part.toolCallId),
        ) ?? false;
      const claimsStep = notice.includes("Your last step before the cut");
      COVERAGE.carried += claimsStep ? 1 : 0;
      COVERAGE.summarized += notice.includes("<summary>") ? 1 : 0;
      if (claimsStep !== boundaryResultSent) {
        this.fail(
          op,
          "carried-step-notice",
          `the notice ${claimsStep ? "claims" : "denies"} a carried step; a result from the boundary is ${boundaryResultSent ? "" : "not "}sent`,
        );
      }
    } else if (session.rolledOverAfterMessageId !== undefined) {
      COVERAGE.lifted += 1;
    }

    // The newest step's results, when only the person's words and replies
    // that failed follow it.
    const step = history.findLast(
      (message) =>
        message.role === "assistant" && !failedBeforeAResult(message),
    );
    if (step?.role === "assistant" && step.metadata.error === undefined) {
      const finished = step.parts.filter(
        (part) =>
          isToolPart(part) &&
          (part.state === "output-available" || part.state === "output-error"),
      );
      const missing = finished.filter(
        (part) => isToolPart(part) && !sentResults.has(part.toolCallId),
      );
      if (missing.length > 0) {
        this.fail(
          op,
          "newest-step-results",
          `${missing.length.toString()} of the newest step's results are not sent`,
        );
      }
    }
  }

  async run(ops: readonly Op[]): Promise<Broken | undefined> {
    await this.start();
    for (const [index, op] of ops.entries()) {
      switch (op.kind) {
        case "user":
        case "steer": {
          await this.user(
            op.chars,
            op.kind === "user" && op.attach,
            op.kind === "user" && op.instructed,
          );
          break;
        }
        case "wake": {
          await this.wake();
          break;
        }
        case "step": {
          await this.step(op);
          break;
        }
        case "fail": {
          await this.failed(op.overflow);
          break;
        }
        case "switch": {
          this.focus.model = op.model;
          break;
        }
        case "fork": {
          await this.fork();
          break;
        }
        case "focus": {
          this.focus = op.on === "task" && this.task ? this.task : this.chat;
          break;
        }
        case "prepare": {
          await this.prepare(index, op);
          break;
        }
      }
      if (this.broken.length > 0) {
        return this.broken[0];
      }
    }
    return undefined;
  }
}

class SummaryFailed extends Error {}

/** Whether a message is a reply that failed with no call of its own finished. */
function failedBeforeAResult(message: SessionMessage.WithParts): boolean {
  return (
    message.role === "assistant" &&
    message.metadata.error !== undefined &&
    !message.parts.some(isToolPart)
  );
}

/** The clearings recorded in a history. */
function clearings(history: readonly SessionMessage.WithParts[]): number {
  return history
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "data-toolResultsCleared").length;
}

function firstDifference(a: ModelMessage[], b: ModelMessage[]): string {
  const index = a.findIndex(
    (message, at) => JSON.stringify(message) !== JSON.stringify(b[at]),
  );
  return `${a.length.toString()} vs ${b.length.toString()} messages, first differing at ${index.toString()}: ${JSON.stringify(a[index]).slice(0, 300)} / ${JSON.stringify(b[index]).slice(0, 300)}`;
}

let runs = 0;

async function runOps(
  ops: readonly Op[],
  check: ReadonlySet<Invariant>,
): Promise<Broken | undefined> {
  runs += 1;
  return new Driver(`rollover-${runs.toString()}`, check).run(ops);
}

/**
 * The fewest operations, removed one at a time, that still break `invariant`.
 * Each removal keeps the rest of the sequence as it was, so the result reads
 * as a test someone could have written.
 */
async function shrink(
  ops: readonly Op[],
  invariant: Invariant,
  check: ReadonlySet<Invariant>,
): Promise<Op[]> {
  let smallest = [...ops];
  let progress = true;
  while (progress) {
    progress = false;
    for (let index = smallest.length - 1; index >= 0; index--) {
      const candidate = smallest.filter((_, at) => at !== index);
      const broken = await runOps(candidate, check);
      if (broken?.invariant === invariant) {
        smallest = candidate.slice(0, broken.op + 1);
        progress = true;
        break;
      }
    }
  }
  return smallest;
}

/** What the sweep reached, so a change that stops it rolling over shows. */
const COVERAGE = {
  carried: 0,
  clearings: 0,
  lifted: 0,
  requests: 0,
  rollovers: 0,
  summarized: 0,
  taskRequests: 0,
};

/**
 * Knobs for exploring by hand: more sequences, other seeds, or one invariant
 * alone (a known-broken one, say) to find and shrink its cases.
 */
const SEQUENCES = Number(process.env.ROLLOVER_SEQUENCES ?? 100);
const FIRST_SEED = Number(process.env.ROLLOVER_SEED ?? 1);
const CHECKED = new Set<Invariant>(
  process.env.ROLLOVER_ONLY === undefined
    ? INVARIANTS.filter((invariant) => !KNOWN_BROKEN.has(invariant))
    : INVARIANTS.filter((invariant) =>
        process.env.ROLLOVER_ONLY?.split(",").includes(invariant),
      ),
);

/** Where `invariant` alone breaks over `ops`, if it does. */
function brokenBy(ops: Op[], invariant: Invariant) {
  return runOps(ops, new Set([invariant]));
}

describe("context rollover invariants", () => {
  it(`hold over ${SEQUENCES.toString()} random conversations`, async () => {
    for (let seed = FIRST_SEED; seed < FIRST_SEED + SEQUENCES; seed++) {
      const ops = generate(seed);
      const broken = await runOps(ops, CHECKED);
      if (broken !== undefined) {
        const smallest = await shrink(ops, broken.invariant, CHECKED);
        const again = await runOps(smallest, CHECKED);
        expect.fail(
          [
            `seed ${seed.toString()}: ${broken.invariant} at op ${broken.op.toString()}: ${broken.detail}`,
            `shrunk to ${smallest.length.toString()} ops: ${again?.detail ?? "(no longer fails)"}`,
            ...smallest.map((op) => JSON.stringify(op)),
            ...(process.env.ROLLOVER_DEBUG
              ? [
                  "unshrunk:",
                  ...ops
                    .slice(0, broken.op + 1)
                    .map(
                      (op, index) =>
                        `${index.toString()} ${JSON.stringify(op)}`,
                    ),
                ]
              : []),
          ].join("\n"),
        );
      }
    }
    if (process.env.ROLLOVER_DEBUG) {
      console.log(COVERAGE);
    }
    // About half what the first 100 seeds reach (1,276 requests, 120
    // rollovers), so a change that stops the sweep reaching a path fails here.
    if (SEQUENCES >= 100 && process.env.ROLLOVER_ONLY === undefined) {
      expect(COVERAGE.requests).toBeGreaterThan(600);
      expect(COVERAGE.rollovers).toBeGreaterThan(60);
      expect(COVERAGE.summarized).toBeGreaterThan(70);
      expect(COVERAGE.carried).toBeGreaterThan(135);
      expect(COVERAGE.lifted).toBeGreaterThan(22);
      expect(COVERAGE.clearings).toBeGreaterThan(14);
      expect(COVERAGE.taskRequests).toBeGreaterThan(165);
    }
  }, 120_000);

  // Bugs the sweep found, shrunk, each kept so it stays fixed.
  describe("found by the sweep", () => {
    const user: Op = {
      attach: false,
      chars: 40,
      instructed: false,
      kind: "user",
    };
    const step = (load: number, tools: ToolKind[]): Op => ({
      kind: "step",
      load,
      text: false,
      tools,
    });
    const prepare = (summarize: SummarizeKind = "absent"): Op => ({
      kind: "prepare",
      summarize,
      twice: false,
    });

    // A rollover drawn at a message the person sent mid-turn carries the
    // step before it, whose screenshot the model has not read yet
    // (`carriedStepId`).
    it("keeps the newest step's results when the person writes mid-turn", async () => {
      expect(
        await brokenBy(
          [
            user,
            step(1.05, ["text"]),
            step(1.05, ["text"]),
            step(1.05, ["text"]),
            step(1.05, ["screenshot"]),
            { chars: 40, kind: "steer" },
            prepare(),
          ],
          "newest-step-results",
        ),
      ).toBeUndefined();
    });

    // The reply that was refused, or cut off, is the newest message at the
    // retry, and the results it left unread are the step's before it.
    it.each([true, false])(
      "keeps the newest step's results past a reply that failed (refused for size: %s)",
      async (overflow) => {
        expect(
          await brokenBy(
            [
              user,
              step(1.05, ["text"]),
              step(1.05, ["text"]),
              step(1.05, ["text"]),
              step(1.05, ["text"]),
              { kind: "fail", overflow },
              prepare(),
            ],
            "newest-step-results",
          ),
        ).toBeUndefined();
      },
    );

    // The same cut in a task: its first request rolls over at its
    // assignment, and carries the chat's step it was forked from (seed 3,
    // shrunk).
    it("keeps the step a task was forked from when its first request rolls over", async () => {
      expect(
        await brokenBy(
          [
            user,
            step(1.05, ["text"]),
            step(1.05, ["text"]),
            step(1.05, ["text"]),
            step(0.2, ["screenshot"]),
            { kind: "fork" },
            prepare("ok"),
          ],
          "newest-step-results",
        ),
      ).toBeUndefined();
    });

    // A request with no new count since a clearing (here a retry after a
    // failed reply) neither clears again nor summarizes on the count the
    // clearing already answered (`measuredSinceClearing`; seed 73).
    it("waits for a new count before acting again after a clearing", async () => {
      expect(
        await brokenBy(
          [
            user,
            { kind: "switch", model: "stepped" },
            step(0.2, ["bigText"]),
            step(0.2, ["bigText"]),
            step(0.2, ["bigText"]),
            step(0.2, ["bigText"]),
            step(0.9, ["text"]),
            prepare("none"),
            { kind: "fail", overflow: false },
            prepare("ok"),
          ],
          "acts-once-per-count",
        ),
      ).toBeUndefined();
    });

    // Four refusals for size are no turns to reclaim, since no request sends
    // them (`sendsSomething`), so they roll nothing over (seed 87, shrunk).
    it("rolls over only when that drops something the request sent", async () => {
      expect(
        await brokenBy(
          [
            { attach: true, chars: 40, instructed: false, kind: "user" },
            { kind: "fail", overflow: true },
            { kind: "fail", overflow: true },
            { kind: "fail", overflow: true },
            { kind: "fail", overflow: true },
            prepare(),
          ],
          "rollover-drops-only-failed-replies",
        ),
      ).toBeUndefined();
    });

    // A short reply since the last cut is carried whole again, so a refusal
    // that cut early for it would send the same request (seed 5006, shrunk).
    it("does not cut early where that makes the request no smaller", async () => {
      expect(
        await brokenBy(
          [
            user,
            step(1.05, ["sent"]),
            step(1.05, ["sent"]),
            step(1.05, ["image"]),
            step(1.5, ["pending"]),
            prepare("none"),
            { kind: "step", load: 0.88, text: true, tools: [] },
            { attach: true, chars: 389, instructed: false, kind: "user" },
            { kind: "fail", overflow: true },
            prepare("throws"),
          ],
          "rollover-drops-only-failed-replies",
        ),
      ).toBeUndefined();
    });
  });
});
