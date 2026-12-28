import { type AIGatewayModel } from "@instrument-org/ai-gateway";

import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { effectiveContextLength } from "./effective-context-length";
import { isToolPart } from "./is-tool-part";
import { readModelWindow } from "./model-window";
import {
  contextLimit,
  estimatedTokensOf,
  projectedPromptTokens,
} from "./tool-result-clearing";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * What a chat no request has been counted for is taken to hold: the system
 * prompt, the tools and a first message.
 */
const UNCOUNTED_CHAT_TOKENS = 30_000;

/**
 * What a read may take in a chat already at its limit. The reply's reserve has
 * room for it, and the next request clears or summarizes the chat.
 */
const LEAST_TOKENS = 6000;

/** Kept free of the window in a chat past even its reserve. */
const WINDOW_MARGIN_TOKENS = 2000;

/**
 * Room given to the reads of a session's newest reply, whose results its
 * records may not have yet: a reply can ask for several files at once.
 */
const given = new Map<
  StoreId.Session,
  { messageId: StoreId.Message; rooms: Map<StoreId.Part, number> }
>();

/**
 * How many tokens a read may add to the next request, at most `wanted`: what
 * is left before the chat clears older results or is summarized
 * (`contextLimit`), less what this reply's other calls returned or are
 * reading. Without this a read that fits an empty chat would push a full one
 * past the model's window, which only shows once the provider refuses it.
 */
export async function roomForRead({
  chatId,
  messageId,
  model,
  partId,
  sessionId,
  wanted,
}: {
  chatId: ChatId;
  messageId: StoreId.Message;
  model: AIGatewayModel.Type;
  partId: StoreId.Part;
  sessionId: StoreId.Session;
  wanted: number;
}): Promise<number> {
  const limit = contextLimit(model);
  if (limit === undefined) {
    return wanted;
  }
  const messages =
    (await readModelWindow({
      chatId,
      model: model.canonicalId,
      sessionId,
    }).catch((error: unknown) => {
      getWorkspaceConfig().captureException(error, {
        area: "room-for-read",
        chatId,
      });
      return undefined;
    })) ?? [];

  // No await from here on, so two reads at once never take the same room.
  const before = given.get(sessionId);
  const rooms =
    before?.messageId === messageId
      ? before.rooms
      : new Map<StoreId.Part, number>();
  for (const part of messages.flatMap((message) => message.parts)) {
    if (isToolPart(part) && part.state === "output-available") {
      rooms.delete(part.metadata.id);
    }
  }
  let taken = occupiedTokens(messages);
  for (const room of rooms.values()) {
    taken += room;
  }
  const window = effectiveContextLength(model) ?? Infinity;
  const room = Math.max(
    0,
    Math.min(
      wanted,
      Math.max(
        limit.tokens - taken,
        Math.min(LEAST_TOKENS, window - WINDOW_MARGIN_TOKENS - taken),
      ),
    ),
  );
  rooms.set(partId, room);
  given.set(sessionId, { messageId, rooms });
  return room;
}

/**
 * The newest count a model reported for the session, whichever model that was,
 * with what the reply it counted and its calls have added since.
 */
function occupiedTokens(messages: readonly SessionMessage.WithParts[]): number {
  const counted = messages.findLast(
    (message) =>
      message.role === "assistant" &&
      message.metadata.usage?.inputTokens !== undefined,
  );
  if (counted?.role !== "assistant") {
    return UNCOUNTED_CHAT_TOKENS;
  }
  const outputs = new Map(
    messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        isToolPart(part) && part.state === "output-available"
          ? [[part.toolCallId, part.output as unknown] as const]
          : [],
      ),
    ),
  );
  return (
    projectedPromptTokens({
      messages,
      modelId: counted.metadata.modelId,
      tokensOf: (toolCallId) => {
        const { characters, files } = sizeOf(outputs.get(toolCallId));
        return estimatedTokensOf(characters, files);
      },
    }) ?? UNCOUNTED_CHAT_TOKENS
  );
}

/**
 * The text and files in a call's stored output, whose files are blobs' names
 * or, in the reply under way, their bytes (`part-blobs.ts`).
 */
function sizeOf(value: unknown): { characters: number; files: number } {
  if (typeof value !== "object" || value === null) {
    const characters =
      typeof value === "string"
        ? value.length
        : value === undefined
          ? 0
          : JSON.stringify(value).length;
    return { characters, files: 0 };
  }
  let characters = 0;
  let files = 0;
  for (const [key, held] of Object.entries(value)) {
    if (key === "base64Data" || key === "blob") {
      files += 1;
      continue;
    }
    const inside = sizeOf(held);
    characters += inside.characters;
    files += inside.files;
  }
  return { characters, files };
}
