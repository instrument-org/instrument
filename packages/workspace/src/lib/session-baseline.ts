import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { err, ok, Result } from "neverthrow";
import ms from "ms";
import { alphabetical } from "radashi";

import { type AnyAgent } from "../agents/types";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { ChatWrites } from "./chat-writes";
import { isFromUser } from "./message-gap";
import { type SessionHistory } from "./records/fold";
import { type WorkspaceServices } from "./workspace-services";

/**
 * A session's baseline is its system prompt and context message: the front of
 * every request it sends, and so the bytes a provider's cache is keyed on.
 *
 * It is written once and then read back verbatim. Whatever changes after it
 * reaches the model as a note on the message where the change was seen (a new
 * day, another computer, a folder granted), never as an edit to it. It is
 * written again only when:
 *
 * - the session has none yet;
 * - a build bumps `SESSION_CONTEXT_VERSION`, for a change old chats must hear
 *   sooner than the two below bring it;
 * - the session's window rolled over past it. The rollover already rewrites
 *   the front of the request, so this costs nothing extra;
 * - the person writes after the session sat idle for `CACHE_COLD_AFTER_MS`,
 *   and this build's system prompt is not the stored one. The provider has
 *   dropped its cache by then, so the request is read in full either way.
 *
 * The last two are how a release's new system prompt reaches a chat that
 * began on an older one. A system prompt that differs is never a reason on its
 * own: an app update and a chat moving to a computer on another build both
 * look like that, and rewriting on either would miss a cache still warm.
 */

/**
 * How long after a session's last reply its provider's cache is taken to be
 * gone. Claude keeps one for an hour at most, and in real chats on ChatGPT,
 * Claude, Grok and Instrument's own models none outlived four hours. OpenAI's
 * API may keep one for up to 24, typically 30 minutes: there a rewrite can
 * cost one uncached request, once for each prompt a chat is brought up to.
 * `docs/follow-ups/prompt-cache-lifetimes.md` says how to measure it again.
 */
const CACHE_COLD_AFTER_MS = ms("4 hours");

/**
 * Which shape of baseline this build writes. Bump it only when what
 * `agent.getMessages` writes cannot wait for a rollover or a long absence:
 * every chat then writes its baseline again, once, on its next turn.
 *
 * A baseline marked older (or not at all, from before the marker existed) is
 * written again; one marked newer is kept, since an older build running
 * against a newer baseline has nothing better to put there.
 */
export const SESSION_CONTEXT_VERSION = 45;

/** Why a session's baseline has to be written now. */
type Due = "newer-prompt" | "none" | "older-shape" | "rolled-over";

/**
 * The baseline a session's requests start with, oldest message first: its
 * own once it has written one, else the one it inherited from the chat it was
 * forked from.
 */
export function baselineInForce({
  inherited,
  own,
}: Pick<
  SessionHistory,
  "inherited" | "own"
>): SessionMessage.ContextWithParts[] {
  const written = own.filter(isContextMessage);
  // ulid sorts oldest to newest.
  return alphabetical(
    written.length > 0 ? written : inherited.filter(isContextMessage),
    (message) => message.id,
  );
}

function isContextMessage(
  message: SessionMessage.WithParts,
): message is SessionMessage.ContextWithParts {
  return message.role === "session-context";
}

/**
 * Whether the session's newest message came so long after its last reply that
 * the provider's cache is taken to be gone, read from the messages' own times.
 */
export function isCacheCold(messages: readonly SessionMessage.WithParts[]) {
  const said = alphabetical(
    messages.filter((message) => !isContextMessage(message)),
    (message) => message.id,
  );
  const newest = said.at(-1);
  const reply = said.findLast((message) => message.role === "assistant");
  if (newest === undefined || reply === undefined) {
    return false;
  }
  const repliedAt = reply.metadata.finishedAt ?? reply.metadata.createdAt;
  return (
    newest.metadata.createdAt.getTime() - repliedAt.getTime() >=
    CACHE_COLD_AFTER_MS
  );
}

/**
 * Whether the session's newest message is the person coming back to it after
 * its provider's cache went cold (`isCacheCold`).
 *
 * Only a message the person sent, since that one carries a note for each thing
 * that changed since the session was last told (`newMessage`). A scheduled run
 * carries some of those notes (`changesSinceTold`) and any other wake none, so
 * a baseline written on a wake could sit in front of older notes with nothing
 * after them to say which is current.
 */
function cameBackCold(messages: SessionMessage.WithParts[]) {
  const said = alphabetical(
    messages.filter((message) => !isContextMessage(message)),
    (message) => message.id,
  );
  const newest = said.at(-1);
  return newest !== undefined && isFromUser(newest) && isCacheCold(messages);
}

/** The system prompt `baseline` holds. */
function promptIn(baseline: SessionMessage.ContextWithParts[]) {
  return baseline
    .filter((message) => message.metadata.realRole === "system")
    .flatMap((message) => message.parts)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
}

/**
 * Why `baseline` has to be written again, or undefined while it stands.
 *
 * @param rolledOverAfterMessageId The boundary of the session's window in
 * force for this request, if it has rolled over.
 */
function baselineDue({
  agent,
  baseline,
  messages,
  rolledOverAfterMessageId,
}: {
  agent: AnyAgent;
  baseline: SessionMessage.ContextWithParts[];
  messages: SessionMessage.WithParts[];
  rolledOverAfterMessageId: StoreId.Message | undefined;
}): Due | undefined {
  const newest = baseline.at(-1);
  if (newest === undefined) {
    return "none";
  }
  if (
    baseline.some(
      (message) =>
        (message.metadata.contextVersion ?? 0) < SESSION_CONTEXT_VERSION,
    )
  ) {
    return "older-shape";
  }
  if (
    rolledOverAfterMessageId !== undefined &&
    newest.id < rolledOverAfterMessageId
  ) {
    return "rolled-over";
  }
  if (
    cameBackCold(messages) &&
    !baseline.some(
      (message) =>
        (message.metadata.contextVersion ?? 0) > SESSION_CONTEXT_VERSION,
    ) &&
    promptIn(baseline) !== agent.systemPrompt()
  ) {
    return "newer-prompt";
  }
  return undefined;
}

/**
 * The baseline this request starts with: the one in force, or a new one
 * written when `baselineDue` says so. A new one replaces the session's own
 * rather than joining it, since two baselines in the store are two in every
 * later request; one it inherited stays with the chat it belongs to.
 */
export async function sessionBaseline({
  agent,
  chatId,
  history,
  model,
  rolledOverAfterMessageId,
  services,
  sessionId,
}: {
  agent: AnyAgent;
  chatId: ChatId;
  history: Pick<SessionHistory, "inherited" | "messages" | "own">;
  model: AIGatewayModel.Type;
  rolledOverAfterMessageId: StoreId.Message | undefined;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
}) {
  const baseline = baselineInForce(history);
  if (
    baselineDue({
      agent,
      baseline,
      messages: history.messages,
      rolledOverAfterMessageId,
    }) === undefined
  ) {
    return ok(baseline);
  }

  // Together, so no reader finds a session between two baselines.
  const replaced = history.own
    .filter(isContextMessage)
    .map((stored) => stored.id);
  if (replaced.length > 0) {
    const removed = await ChatWrites.retract(chatId, sessionId, replaced);
    if (removed.isErr()) {
      return err(removed.error);
    }
  }

  const written = (
    await agent.getMessages({ chatId, model, sessionId }, services)
  ).map((message) => ({
    ...message,
    metadata: {
      ...message.metadata,
      contextVersion: SESSION_CONTEXT_VERSION,
    },
  }));
  const saved = Result.combine(
    await Promise.all(
      written.map((message) =>
        ChatWrites.saveMessageWithParts(message, chatId),
      ),
    ),
  );
  if (saved.isErr()) {
    // Part of a baseline reads as the whole of one, current and in force,
    // so what was saved goes, and the next request writes it all again.
    await ChatWrites.retract(
      chatId,
      sessionId,
      written.map((message) => message.id),
    );
    return err(saved.error);
  }
  return ok(written);
}
