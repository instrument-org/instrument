import { modelDisplayName } from "@instrument-org/ai-gateway/electron";

import { type Session } from "../../schemas/session";
import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { TOOL_NAMES } from "../../tools/name";
import { isDeveloperNotePart } from "../data-part-visibility";
import { isToolPart } from "../is-tool-part";
import { type ChatRead } from "./chat-records";
import { BlobNotAtHand } from "./blobs";
import { historyOf, mapHistory, type SessionHistory } from "./fold";
import { getWorkspaceConfig } from "../workspace-config";
import {
  type LoadBlob,
  partFromRecord,
  partFromRecordWithoutUnread,
} from "./part-blobs";
import { sessionOf } from "./session-of";

/**
 * The reads a chat is drawn and sent from, each made from one `ChatRead`:
 *
 * - list: every session of the chat, in the shape the list reads.
 * - conversation: what the chat view draws for everyone.
 * - steps: the rest of the transcript, for developer mode and the task
 *   page's tool rows. Merged with the conversation by part id
 *   (`mergeViews`), the two are the whole transcript.
 * - live: what the running turn holds in memory and never writes.
 * - history: the transcript as stored, which a model request narrows to
 *   its window and reads the bytes back for (`withBytesView`).
 * - search: who said what, in words.
 *
 * A task's history starts with its parent's messages up to where it forked,
 * unless a view is asked for the session's own alone.
 */

/** What a view of a session reads. */
interface HistoryOptions {
  /** Whether a task's history starts with its parent's messages. */
  inherited?: boolean;
  /** Only these messages, for a reader following a change to them. */
  only?: ReadonlySet<StoreId.Message>;
}

/**
 * Parts of the conversation that are no data part shown to everyone: the
 * words, the cards the person answers, and what the conversation is drawn
 * from or kept beside without being shown.
 */
const CONVERSATION_PARTS = new Set<string>([
  "data-attachments",
  "data-layoutChanges",
  "data-maxSteps",
  "data-viewContext",
  "text",
  `tool-${TOOL_NAMES.choose}`,
  `tool-${TOOL_NAMES.connectApp}`,
  `tool-${TOOL_NAMES.offerFeedback}`,
]);

/** How many bytes of blobs the steps view keeps read, across chats. */
const INFLATED_BYTES = 32 * 1024 * 1024;

/** Blobs read for the steps view, oldest read first; a name is its bytes' hash. */
const inflatedBlobs = new Map<string, Uint8Array>();

/** Every session of the chat as the list and its callers read a session. */
export function listView(read: ChatRead): Session.Type[] {
  return read.chat.sessions.map(sessionOf);
}

/**
 * The ids of the session's messages, oldest first: what a reader that only
 * places a message among the others needs, without reading any of them.
 */
export function messageIdsView(
  read: ChatRead,
  sessionId: StoreId.Session,
  options: HistoryOptions = {},
): StoreId.Message[] {
  return recordedMessagesOf(read, sessionId, options).map(
    (message) => message.id,
  );
}

/**
 * What the chat view draws for everyone: user and assistant messages, each
 * with the parts that show in the conversation.
 */
export function conversationView(
  read: ChatRead,
  sessionId: StoreId.Session,
  options: HistoryOptions = {},
): SessionMessage.WithParts[] {
  return messagesOf(read, sessionId, options).flatMap((message) =>
    isConversational(message)
      ? [
          {
            ...message,
            parts: message.parts.filter((part) =>
              inConversation(message, part),
            ),
          },
        ]
      : [],
  );
}

/**
 * Every part the conversation leaves out, in order: tool calls, reasoning,
 * the session's context and the data parts only developer mode shows. A
 * call's returned bytes are read back from their blob, unless the reader
 * says it is not showing them (`bytes: false`), which spends no read on one.
 * A reader the person is waiting on (`promptly`) has a blob not at hand
 * (`readBlobPromptly`) left out as one that could not be read.
 */
export async function stepsView(
  read: ChatRead,
  sessionId: StoreId.Session,
  {
    bytes = true,
    promptly = false,
    ...options
  }: HistoryOptions & { bytes?: boolean; promptly?: boolean } = {},
): Promise<SessionMessage.WithParts[]> {
  const load = cachedLoad(promptly ? read.loadPromptly : read.load);
  const steps: SessionMessage.WithParts[] = [];
  for (const message of messagesOf(read, sessionId, options)) {
    const parts = message.parts.filter(
      (part) => !inConversation(message, part),
    );
    if (parts.length === 0 && isConversational(message)) {
      continue;
    }
    steps.push({
      ...message,
      parts: bytes
        ? await Promise.all(parts.map((part) => inflated(part, load)))
        : parts,
    });
  }
  return steps;
}

/**
 * The session's running turn as it stands in memory: the reply under way,
 * with only the parts it holds that are not written yet. Merged after the
 * conversation and steps, they stand over what was written.
 */
export function liveView(
  read: ChatRead,
  sessionId: StoreId.Session,
  { only }: Pick<HistoryOptions, "only"> = {},
): SessionMessage.WithParts[] {
  const turn = read.live.get(sessionId);
  if (!turn) {
    return [];
  }
  const written = new Map(
    (
      read.chat.sessions.find((session) => session.id === sessionId)
        ?.messages ?? []
    ).map((message) => [message.id, message]),
  );
  const ids = new Set(
    [
      ...(turn.message ? [turn.message.id] : []),
      ...[...turn.parts.values()].map((part) => part.metadata.messageId),
    ].filter((id) => !only || only.has(id)),
  );
  return [...ids].toSorted(byId).flatMap((id) => {
    const message = turn.message?.id === id ? turn.message : written.get(id);
    if (!message) {
      return [];
    }
    const parts = [...turn.parts.values()]
      .filter((part) => part.metadata.messageId === id)
      .toSorted((a, b) => byId(a.metadata.id, b.metadata.id));
    // The running request goes on writing into what it handed over (how the
    // message ended, its usage, the words of a part still arriving), so a
    // reader gets a copy: one that held on to the request's own objects would
    // find them already changed when compared with the next read, and see no
    // change at all.
    return [{ ...structuredClone(message), parts: structuredClone(parts) }];
  });
}

/**
 * Views of one session as one transcript: messages in the order the views
 * give them, one a later view adds by its id, each with the parts every
 * view gave it by part id, a later view's part and message standing over an
 * earlier one's.
 */
export function mergeViews(
  ...views: SessionMessage.WithParts[][]
): SessionMessage.WithParts[] {
  const merged = new Map<string, SessionMessage.WithParts>();
  for (const message of views.flat()) {
    const earlier = merged.get(message.id);
    if (!earlier) {
      merged.set(message.id, message);
      continue;
    }
    const parts = new Map(
      earlier.parts.map((part) => [part.metadata.id, part]),
    );
    for (const part of message.parts) {
      parts.set(part.metadata.id, part);
    }
    merged.set(message.id, {
      ...message,
      parts: [...parts.values()].toSorted((a, b) =>
        byId(a.metadata.id, b.metadata.id),
      ),
    });
  }
  const [first = [], ...rest] = views;
  return rest
    .reduce(
      (order, view) => mergedOrder(order, view),
      first.map(({ id }) => id),
    )
    .flatMap((id) => merged.get(id) ?? []);
}

/** `order` with the messages of `view` it has none of, each put in by its id. */
function mergedOrder(
  order: StoreId.Message[],
  view: readonly SessionMessage.WithParts[],
): StoreId.Message[] {
  const placed = new Set(order);
  const added = view.map(({ id }) => id).filter((id) => !placed.has(id));
  if (added.length === 0) {
    return order;
  }
  const next: StoreId.Message[] = [];
  let at = 0;
  for (const id of added) {
    // Past the last message before it, so one above another out of id order
    // stays with it.
    const before = order.findLastIndex((each) => each < id);
    for (; at <= before; at++) {
      next.push(...order.slice(at, at + 1));
    }
    next.push(id);
  }
  return [...next, ...order.slice(at)];
}

/**
 * The messages with the bytes their calls returned read back from their
 * blobs: what a model request is built from, once it has chosen what it
 * sends. A blob that is gone leaves its call an error saying so.
 */
export function withBytesView(
  read: ChatRead,
  messages: readonly SessionMessage.WithParts[],
): Promise<SessionMessage.WithParts[]> {
  return Promise.all(
    messages.map(async (message) => ({
      ...message,
      parts: await Promise.all(
        message.parts.map((part) => inflated(part, read.load)),
      ),
    })),
  );
}

/**
 * The session's history as it is stored (`SessionHistory`), without a
 * developer's notes. No blob is read back and no rollover applies.
 */
export function historyView(
  read: ChatRead,
  sessionId: StoreId.Session,
): SessionHistory {
  return mapHistory(historyOf(read.chat, sessionId), withoutDeveloperNotes);
}

/**
 * The stored history with the parts kept for a developer alone, which no other
 * view holds: what a request went out with and how one failed being built. A
 * message is empty or not, and a turn stands where it stands, the same with
 * them as without, so they are read here or not at all.
 */
export function developerHistoryView(
  read: ChatRead,
  sessionId: StoreId.Session,
): SessionMessage.WithParts[] {
  return recordedMessagesOf(read, sessionId, {});
}

/**
 * Every message of the session with every part it holds, oldest first, each
 * call's returned bytes read back from its blob: what a transcript saved or
 * copied out of the chat carries, where the conversation and the steps each
 * carry a side of it. No context rollover applies, since a transcript is the
 * whole session rather than a request built from it.
 */
export async function everyMessageView(
  read: ChatRead,
  sessionId: StoreId.Session,
  options: HistoryOptions = {},
): Promise<SessionMessage.WithParts[]> {
  const load = cachedLoad(read.load);
  return Promise.all(
    messagesOf(read, sessionId, options).map(async (message) => ({
      ...message,
      parts: await Promise.all(
        message.parts.map((part) => inflated(part, load)),
      ),
    })),
  );
}

/** The hosts the session's own browser has been on, oldest first. */
export function sitesView(
  read: ChatRead,
  sessionId: StoreId.Session,
): string[] {
  return read.chat.sessions.find(({ id }) => id === sessionId)?.sites ?? [];
}

/** The hosts any session of the chat has been on, its tasks' included, each once. */
export function chatSitesView(read: ChatRead): string[] {
  return [...new Set(read.chat.sessions.flatMap(({ sites }) => sites ?? []))];
}

/**
 * What the session's context meter shows: the input tokens the last reply
 * that reported any was built from, the model asked for that reply, whose
 * tokenizer counted them, and the name of the model that served it (the
 * one a router such as Auto picked). Zero, and no model, where no reply has
 * reported one.
 */
export function contextTokensView(
  read: ChatRead,
  sessionId: StoreId.Session,
): { inputTokens: number; modelId?: string; modelName?: string } {
  const reported = recordedMessagesOf(read, sessionId, {}).findLast(
    (message) =>
      message.role === "assistant" &&
      Number.isFinite(message.metadata.usage?.inputTokens) &&
      (message.metadata.usage?.inputTokens ?? 0) > 0,
  );
  return reported?.role === "assistant"
    ? {
        inputTokens: reported.metadata.usage?.inputTokens ?? 0,
        modelId: reported.metadata.modelId,
        ...(modelNameOf(reported.metadata) !== undefined && {
          modelName: modelNameOf(reported.metadata),
        }),
      }
    : { inputTokens: 0 };
}

/**
 * The name of the model that served a reply: its catalog record's, or one
 * derived from the id a router reported (most replies carry only the id),
 * or the model asked for.
 */
function modelNameOf(metadata: SessionMessage.AssistantWithParts["metadata"]) {
  const served = metadata.aiGatewayModelServed;
  if (served !== undefined || metadata.modelIdServed !== undefined) {
    return modelDisplayName(
      served?.canonicalId ?? metadata.modelIdServed ?? "",
      served?.name,
    );
  }
  return metadata.aiGatewayModel?.name;
}

/** The session's messages with the content they hold, and no developer's note. */
function messagesOf(
  read: ChatRead,
  sessionId: StoreId.Session,
  options: HistoryOptions,
): SessionMessage.WithParts[] {
  return recordedMessagesOf(read, sessionId, options).map(
    withoutDeveloperNotes,
  );
}

function withoutDeveloperNotes(
  message: SessionMessage.WithParts,
): SessionMessage.WithParts {
  return message.parts.some(isDeveloperNotePart)
    ? {
        ...message,
        parts: message.parts.filter((part) => !isDeveloperNotePart(part)),
      }
    : message;
}

function recordedMessagesOf(
  read: ChatRead,
  sessionId: StoreId.Session,
  { inherited = true, only }: HistoryOptions,
): SessionMessage.WithParts[] {
  const messages = inherited
    ? historyOf(read.chat, sessionId).messages
    : (read.chat.sessions.find(({ id }) => id === sessionId)?.messages ?? []);
  return only ? messages.filter((message) => only.has(message.id)) : messages;
}

function isConversational(message: SessionMessage.Type): boolean {
  return message.role === "user" || message.role === "assistant";
}

function inConversation(
  message: SessionMessage.Type,
  part: SessionMessagePart.Type,
): boolean {
  if (!isConversational(message)) {
    return false;
  }
  // A task's news shows when the person or the app stopped it; the rest is
  // the chat's to read, as an app's is.
  if (part.type === "data-taskEvent") {
    return part.data.events.some((event) => event.stoppedBy !== undefined);
  }
  if (part.type === "data-appEvent") {
    return false;
  }
  return (
    CONVERSATION_PARTS.has(part.type) ||
    SessionMessageDataPart.kindOf(part.type)?.shown === "always"
  );
}

/**
 * A call's output with its blobs read back into `base64Data`. A blob that is
 * gone or cannot be read takes only the file it held out of the output, so
 * what a command printed beside a screenshot stays; a call whose output was
 * that file becomes an error that says so. Either way the request is built,
 * since a call read this way is sent on every request after it.
 */
async function inflated(
  part: SessionMessagePart.Type,
  load: LoadBlob,
): Promise<SessionMessagePart.Type> {
  try {
    return await partFromRecord(part, load);
  } catch (error) {
    if (!isToolPart(part)) {
      throw error;
    }
    if (!isMissing(error) && !(error instanceof BlobNotAtHand)) {
      getWorkspaceConfig().captureException(error, { area: "chat-blobs" });
    }
    return (
      (await partFromRecordWithoutUnread(part, load)) ??
      SessionMessagePart.coerce({
        ...part,
        errorText: isMissing(error)
          ? "The file this call returned is no longer in the chat's records."
          : "The file this call returned could not be read.",
        state: "output-error",
      })
    );
  }
}

/**
 * Reads blobs through a cache shared by every chat's steps, under a byte
 * budget. A blob not at hand is refused again at once for the rest of the
 * view, rather than waited on a second time.
 */
function cachedLoad(load: LoadBlob): LoadBlob {
  const notAtHand = new Map<string, BlobNotAtHand>();
  return async (name) => {
    const cached = inflatedBlobs.get(name);
    if (cached) {
      inflatedBlobs.delete(name);
      inflatedBlobs.set(name, cached);
      return cached;
    }
    const refused = notAtHand.get(name);
    if (refused) {
      throw refused;
    }
    const bytes = await load(name).catch((error: unknown) => {
      if (error instanceof BlobNotAtHand) {
        notAtHand.set(name, error);
      }
      throw error;
    });
    inflatedBlobs.set(name, bytes);
    let total = 0;
    for (const kept of inflatedBlobs.values()) {
      total += kept.length;
    }
    for (const [oldest, kept] of inflatedBlobs) {
      if (total <= INFLATED_BYTES || oldest === name) {
        break;
      }
      inflatedBlobs.delete(oldest);
      total -= kept.length;
    }
    return bytes;
  };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function byId(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
