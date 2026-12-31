/**
 * A long chat's earlier turns, written before a case's prompt the way the app
 * wrote them: each user message built by `newMessage`, which attaches what
 * the real composer's send does (memory, the view, the browser's tabs, the
 * project), each reply stored beside it, and a price-step rollover every few
 * turns, marked and drawn as `prepareModelMessages` draws one. For a case
 * about what a long chat carries into each fresh window, which a chat that
 * starts with the case's prompt never has.
 */
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway";

import { carriedReplyCharacters } from "../../src/lib/apply-context-rollover";
import { ChatReads } from "../../src/lib/chat-reads";
import { ChatWrites } from "../../src/lib/chat-writes";
import { newMessage } from "../../src/lib/new-message";
import { type ChatId } from "../../src/schemas/chat-id";
import { type SessionMessage } from "../../src/schemas/session/message";
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { StoreId } from "../../src/schemas/store-id";
import { type WorkspaceServices } from "../../src/lib/workspace-services";

export interface SeededTurn {
  /** What the person typed, or the run of the chat's schedule that started the turn. */
  ask: SessionMessageDataPart.ScheduledRunDataPart | string;
  /** The commands the reply ran first, and what each printed. */
  calls?: readonly { command: string; output: string }[];
  /** How long before now the turn was, for one the person comes back to. */
  hoursAgo?: number;
  /** The input tokens the reply's request reported; none when absent. */
  inputTokens?: number;
  /** Calls of other tools the reply made after its commands, each as the records keep one. */
  parts?: readonly ((at: {
    createdAt: Date;
    messageId: StoreId.Message;
    sessionId: StoreId.Session;
  }) => SessionMessagePart.Type)[];
  /** The reply the chat gave. */
  reply: string;
  /** What the window showed as the message was sent. */
  viewing?: SessionMessageDataPart.ViewContextDataPart;
}

/** The window a seeded rollover is drawn under: Haiku 5.5's. */
const SEEDED_WINDOW_TOKENS = 200_000;

/** Spacing between seeded messages, so their ids and times keep their order. */
const MESSAGE_SPACING_MS = 10;

/** A finished bash call, as the records keep one. */
export function bashCall(
  messageId: StoreId.Message,
  sessionId: StoreId.Session,
  at: Date,
  command: string,
  output: string,
): SessionMessagePart.Type {
  return {
    input: { command, explanation: "running it", yieldMs: 10_000 },
    metadata: {
      createdAt: at,
      endedAt: at,
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    output: {
      command,
      commands: [command.split(" ")[0] ?? command],
      durationMs: 4000,
      exitCode: 0,
      omittedBytes: 0,
      output,
    },
    state: "output-available",
    toolCallId: `call-${StoreId.newPartId()}`,
    type: "tool-bash",
  };
}

/** The message a run of the chat's schedule starts on, at the run's own time. */
function runMessage(
  sessionId: StoreId.Session,
  run: SessionMessageDataPart.ScheduledRunDataPart,
): SessionMessage.WithParts {
  const createdAt = new Date(run.due ?? Date.now());
  const id = StoreId.newMessageId();
  return {
    id,
    metadata: { createdAt, sessionId },
    parts: [
      {
        data: run,
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        type: "data-scheduledRun",
      },
    ],
    role: "user",
  };
}

export async function seedChatHistory({
  chatId,
  modelId = "seeded",
  modelURI,
  rolloverEvery,
  services,
  sessionId,
  summary,
  turns,
}: {
  chatId: ChatId;
  /** The model the replies are from; one of its own when absent, so the next turn tells of a switch. */
  modelId?: string;
  modelURI: AIGatewayModelURI.Type;
  /** A rollover after every this many turns; none when absent. */
  rolloverEvery?: number;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  /** The summary each rollover is drawn with, by the turn it follows. */
  summary: (turn: number) => string;
  turns: readonly SeededTurn[];
}): Promise<void> {
  for (const [index, turn] of turns.entries()) {
    const { ask } = turn;
    const turnAt =
      turn.hoursAgo === undefined
        ? undefined
        : new Date(Date.now() - turn.hoursAgo * 60 * 60_000);
    if (typeof ask === "string") {
      const sent = await newMessage({
        chatId,
        modelURI,
        prompt: ask,
        services,
        sessionId,
        ...(turn.viewing ? { viewing: turn.viewing } : {}),
      });
      if (sent.isErr()) {
        throw sent.error;
      }
      const message = turnAt
        ? {
            ...sent.value,
            metadata: { ...sent.value.metadata, createdAt: turnAt },
          }
        : sent.value;
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    } else {
      (
        await ChatWrites.saveMessageWithParts(
          runMessage(sessionId, ask),
          chatId,
        )
      )._unsafeUnwrap();
    }
    await pause();

    const createdAt =
      turnAt ??
      new Date((typeof ask === "string" ? undefined : ask.due) ?? Date.now());
    const metadata = {
      createdAt,
      finishedAt: createdAt,
      modelId,
      providerId: "seeded",
      sessionId,
    };
    // A message for each step, as a turn stores them.
    const steps = [
      ...(turn.calls ?? []).map(
        ({ command, output }) =>
          (id: StoreId.Message) =>
            bashCall(id, sessionId, createdAt, command, output),
      ),
      ...(turn.parts ?? []).map(
        (part) => (messageId: StoreId.Message) =>
          part({ createdAt, messageId, sessionId }),
      ),
    ];
    for (const step of steps) {
      const id = StoreId.newMessageId();
      (
        await ChatWrites.saveMessageWithParts(
          {
            id,
            metadata: { ...metadata, finishReason: "tool-calls" },
            parts: [step(id)],
            role: "assistant",
          },
          chatId,
        )
      )._unsafeUnwrap();
      await pause();
    }
    const replyId = StoreId.newMessageId();
    const reply: SessionMessage.WithParts = {
      id: replyId,
      metadata: {
        ...metadata,
        finishReason: "stop",
        ...(turn.inputTokens !== undefined && {
          usage: usageOf(turn.inputTokens),
        }),
      },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: replyId,
            sessionId,
          },
          text: turn.reply,
          type: "text",
        },
      ],
      role: "assistant",
    };
    (await ChatWrites.saveMessageWithParts(reply, chatId))._unsafeUnwrap();
    await pause();

    if (rolloverEvery !== undefined && (index + 1) % rolloverEvery === 0) {
      await drawRollover({
        boundary: replyId,
        chatId,
        sessionId,
        summary: summary(index + 1),
      });
    }
  }
}

/**
 * A summarized rollover at `boundary`, as `recordRollover` records one: the
 * mark with its summary on the newest message, then the boundary on the
 * session.
 */
export async function drawRollover({
  boundary,
  chatId,
  sessionId,
  summary,
}: {
  boundary: StoreId.Message;
  chatId: ChatId;
  sessionId: StoreId.Session;
  summary: string;
}) {
  const history = (
    await ChatReads.history({ chatId, sessionId })
  )._unsafeUnwrap().messages;
  const users = history.filter((message) => message.role === "user").length;
  (
    await ChatWrites.savePart(
      {
        data: {
          carriedReplyCharacters: carriedReplyCharacters(SEEDED_WINDOW_TOKENS),
          droppedMessages: history.length - users,
          retainedUserMessages: users,
          summary,
        },
        metadata: {
          createdAt: new Date(),
          id: StoreId.newPartId(),
          messageId: boundary,
          sessionId,
        },
        type: "data-contextRollover",
      },
      chatId,
    )
  )._unsafeUnwrap();
  (
    await ChatWrites.rollover({
      after: boundary,
      chatId,
      sessionId,
      usableTokens: undefined,
      windows: undefined,
    })
  )._unsafeUnwrap();
}

function usageOf(inputTokens: number) {
  return {
    inputTokenDetails: {
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      noCacheTokens: inputTokens,
    },
    inputTokens,
    outputTokenDetails: { reasoningTokens: 0, textTokens: 0 },
    outputTokens: 0,
    totalTokens: inputTokens,
  };
}

function pause() {
  return new Promise((resolve) => setTimeout(resolve, MESSAGE_SPACING_MS));
}
