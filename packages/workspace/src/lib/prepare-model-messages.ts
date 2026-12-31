import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { thisDevice } from "./chat/asks";
import { type ModelMessage } from "ai";
import { err, ok, type Result } from "neverthrow";
import path from "node:path";
import { alphabetical, sift } from "radashi";

import { type AnyAgent } from "../agents/types";
import { type Session } from "../schemas/session";
import { SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import { addCacheControlToMessages } from "./add-cache-control";
import { ChatReads } from "./chat-reads";
import { listComputers } from "./computers";
import { isToolPart } from "./is-tool-part";
import { chatAttachmentsDir } from "./chat-dir-utils";
import {
  applyContextRollover,
  carriedReplyCharacters,
  carriedStepId,
  contextRolloverWouldReclaim,
  messagesSinceRollover,
  refusalMayCutEarly,
  rolloverWindowDecision,
  sentReplyCharacters,
  sentPartCount,
} from "./apply-context-rollover";
import {
  contextOccupancyFromMessages,
  usableContextTokens,
} from "./context-budget";
import { ChatWrites } from "./chat-writes";
import { createMemoryPart } from "./create-memory-part";
import { contextOverflowNeedsRollover } from "./context-overflow";
import {
  dropRepeatingReplies,
  dropRetriedFailedMessages,
  dropTrailingFailedMessages,
  dropUnfinishedReasoning,
} from "./drop-trailing-failed-messages";
import { effectiveContextLength } from "./effective-context-length";
import { filterUnsupportedMedia } from "./filter-unsupported-media";
import {
  agentHandoffNotesPath,
  makeHandoffNotesFolder,
  readHandoffNotes,
} from "./handoff-notes";
import { contextRolloverNotice } from "../model-text/request/context-rollover-notice";
import {
  modelAnsweredSinceTold,
  modelChangeSincePreviousTurn,
  withSwitchesOnUserTurns,
} from "./model-change";
import { modelWindow } from "./model-window";
import { checklistTicksSinceTold } from "./checklist-ticks";
import { messageCardStates } from "./message-card-states";
import { limitModelMedia } from "./limit-model-media";
import { normalizeModelImages } from "./normalize-model-images";
import { normalizeToolCallIds } from "./normalize-tool-call-ids";
import {
  dropRefusedMedia,
  modelAsRefused,
  standingRefusals,
} from "./refused-media";
import { chatDir, shellChatsCopy } from "./record-folders";
import { openOwnFileToRead } from "./own-file";
import { ownHistory } from "./records/fold";
import { removeCrossModelReasoningDetails } from "./remove-cross-model-reasoning-details";
import { measureImage } from "./render-image";
import { searchesAsOurOwn } from "./searches-as-our-own";
import { sanitizeModelText } from "./sanitize-model-text";
import { sessionBaseline } from "./session-baseline";
import { withoutLateWords } from "./transcript/late-replies";
import { splitMultipartToolResults } from "./split-multipart-tool-results";
import { whileSummarizing } from "./while-summarizing";
import { markRepeatSearchSources } from "./repeat-search-sources";
import {
  clearOldToolResults,
  firstClearedThroughCall,
  measuredSinceClearing,
  toolResultsClearedThrough,
  withCarriedResultsCapped,
} from "./tool-result-clearing";
import { runStartsFresh } from "./schedule/fresh-start";
import { lateRunNoteDue } from "./schedule/late-run";
import { timeNoticeDue } from "./time-check";
import { getCurrentDate } from "./get-current-date";
import { shellPath } from "./workspace-fs-layout";
import { workspacePlaces } from "./workspace-places";
import { type WorkspaceServices } from "./workspace-services";
import { withoutWithheldNotes } from "./withheld-notes";

/**
 * The session with a verdict for `model` on its rollover boundary, recorded
 * the first time that model is asked with a window this process knows; as
 * it was when there is no boundary, a verdict is already recorded, or the
 * window is unknown (the boundary holds meanwhile). A verdict that cannot be
 * recorded, or that a read-only request may not record, is not acted on, so
 * the request reads only what is stored.
 */
async function withRolloverDecision({
  chatId,
  model,
  readOnly,
  session,
  usable,
}: {
  chatId: ChatId;
  model: string;
  readOnly: boolean;
  session: Session.Type | undefined;
  usable: number | undefined;
}): Promise<Session.Type | undefined> {
  if (
    session?.rolledOverAfterMessageId === undefined ||
    session.rolloverWindows?.[model] !== undefined
  ) {
    return session;
  }
  const decision = rolloverWindowDecision({
    rolledOverUnderUsableTokens: session.rolledOverUnderUsableTokens,
    usable,
  });
  if (decision === undefined || readOnly) {
    return session;
  }
  const decided = {
    ...session,
    rolloverWindows: { ...session.rolloverWindows, [model]: decision },
  };
  const saved = await ChatWrites.rollover({
    after: session.rolledOverAfterMessageId,
    chatId,
    sessionId: session.id,
    usableTokens: session.rolledOverUnderUsableTokens,
    windows: decided.rolloverWindows,
  });
  return saved.isOk() ? decided : session;
}

/** The messages, given oldest first, less the replies and reasoning no request sends. */
function dropUnsent(messages: SessionMessage.WithParts[]) {
  return dropUnfinishedReasoning(
    dropTrailingFailedMessages(
      dropRetriedFailedMessages(dropRepeatingReplies(messages)),
    ),
  );
}

/**
 * How much of the window `messages` fill, read against what a request sends
 * of them, so reasoning in a reply no request carries, or that another model
 * wrote, is not counted.
 */
function occupancyOf(
  messages: SessionMessage.WithParts[],
  model: AIGatewayModel.Type,
) {
  return contextOccupancyFromMessages(
    messages,
    removeCrossModelReasoningDetails({
      messages: dropUnsent(messages),
      model,
    }).messages,
  );
}

/**
 * Marks a message said for this request only and kept nowhere. A model that
 * keeps its own copy of the conversation (a Claude account's Claude Code)
 * sends it with the turn but does not count it as part of what it has seen,
 * since the next request leaves it out or says it differently.
 */
export const TRANSIENT = { instrument: { transient: true } };

const REQUEST_NOTES = new WeakMap<
  ModelMessage,
  SessionMessageDataPart.RequestNoteDataPart
>();

/**
 * A note this request adds after everything stored, with what the session
 * records of it: captured here where the text is added, rather than worked
 * out again later. Recorded on the reply the request produces, it is said
 * again just before that reply on every later request
 * (`SessionMessage.toModelMessages`), so it is shaped as that copy is.
 */
export function requestNote(
  kind: SessionMessageDataPart.RequestNoteDataPart["kind"],
  text: string,
  status?: SessionMessageDataPart.RequestNoteDataPart["status"],
): ModelMessage {
  // In the AI SDK's key order, so a Claude account's fingerprint of the
  // copy said again later is this one's.
  const message: ModelMessage = {
    role: "user",
    content: [{ type: "text", text }],
  };
  REQUEST_NOTES.set(message, { kind, text, ...(status && { status }) });
  return message;
}

/** The notes a request adds, in the order they went on. */
export function requestNotesIn(
  messages: readonly ModelMessage[],
): SessionMessageDataPart.RequestNoteDataPart[] {
  return messages.flatMap((message) => REQUEST_NOTES.get(message) ?? []);
}

/**
 * The window's messages with the notes each reply's request went out with,
 * as `data-requestNote` parts, which only a developer's read holds. Only past
 * the boundary: a step carried across one is sent under a new front, and the
 * notes its old request went out with say nothing true of it there.
 */
async function withRequestNotes({
  after,
  chatId,
  messages,
  sessionId,
}: {
  after: StoreId.Message | undefined;
  chatId: ChatId;
  messages: SessionMessage.WithParts[];
  sessionId: StoreId.Session;
}): Promise<SessionMessage.WithParts[]> {
  const recorded = await ChatReads.developerHistory({
    chatId,
    sessionId,
  }).unwrapOr([]);
  const notes = new Map(
    recorded.flatMap((message) => {
      const parts = message.parts.filter(
        (part) => part.type === "data-requestNote",
      );
      return parts.length === 0 ? [] : [[message.id, parts] as const];
    }),
  );
  return messages.map((message) => {
    const said = notes.get(message.id);
    return said === undefined || (after !== undefined && message.id <= after)
      ? message
      : { ...message, parts: [...message.parts, ...said] };
  });
}

/**
 * The last note of a kind the window says again on the session's own
 * messages, if any. A task's window holds its chat's notes up to where it
 * forked, which were said to the chat and name the chat's notes file.
 */
function lastSaid(
  messages: readonly SessionMessage.WithParts[],
  kind: SessionMessageDataPart.RequestNoteDataPart["kind"],
  own: ReadonlySet<StoreId.Message>,
): SessionMessageDataPart.RequestNoteDataPart | undefined {
  const part = messages
    .filter((message) => own.has(message.id))
    .flatMap(({ parts }) => parts)
    .findLast(
      (one) => one.type === "data-requestNote" && one.data.kind === kind,
    );
  return part?.type === "data-requestNote" ? part.data : undefined;
}

/**
 * Model turns that have to pass after a summary that came to nothing before
 * another is asked for. Each attempt is a request over the whole prefix, so
 * one that keeps failing (the provider refuses it, the model calls a tool
 * instead of writing) would otherwise double the cost of every step. Kept
 * in memory, by the turn count in the window when it failed: an attempt
 * records nothing, so nothing on disk depends on it.
 */
const SUMMARY_RETRY_TURNS = 4;
const failedSummaryAt = new Map<StoreId.Session, number>();

/**
 * What the part that marks the rollover at `boundary` holds, its summary
 * included, so every request after it sends the same one.
 */
function rolloverMark(
  history: readonly SessionMessage.WithParts[],
  boundary: StoreId.Message | undefined,
): SessionMessageDataPart.ContextRolloverDataPart | undefined {
  return history
    .find((message) => message.id === boundary)
    ?.parts.find((part) => part.type === "data-contextRollover")?.data;
}

/** The history a boundary at its newest message would leave. */
function narrowedAt(
  history: readonly SessionMessage.WithParts[],
  replyCharacters: number,
  freshStart: boolean,
): SessionMessage.WithParts[] {
  return applyContextRollover({
    freshStart,
    messages: history,
    replyCharacters,
    rolledOverAfterMessageId: history.at(-1)?.id,
  });
}

/**
 * A rollover recorded at the newest message the session has: everything before
 * it stops being sent but the user's messages and the model's newest replies,
 * and a `data-contextRollover` part marks the cut, with the summary when one
 * was written. Returns the boundary and the history sent from it, or undefined
 * when nothing was recorded, which leaves the session as it was.
 */
async function recordRollover({
  chatId,
  freshStart = false,
  history,
  model,
  sessionId,
  summary,
  usable,
}: {
  chatId: ChatId;
  /**
   * Drawn as a run of the chat's schedule starts fresh, not for lack of room:
   * replies are carried whether or not the window's size is known, and the
   * boundary holds under a model with a larger one.
   */
  freshStart?: boolean;
  /** Every stored message the session is sent from, oldest first. */
  history: readonly SessionMessage.WithParts[];
  model: AIGatewayModel.Type;
  sessionId: StoreId.Session;
  summary:
    | {
        summary: string;
        usage?: SessionMessageDataPart.ContextRolloverDataPart["summaryUsage"];
      }
    | undefined;
  usable: number | undefined;
}): Promise<
  | {
      boundary: StoreId.Message;
      mark: SessionMessageDataPart.ContextRolloverDataPart;
      narrowed: SessionMessage.WithParts[];
    }
  | undefined
> {
  const newest = history.at(-1);

  // Applied before it is recorded, so what gets written down is a boundary
  // that demonstrably changed the request rather than one that only should
  // have. A boundary that drops nothing is not a smaller request by any
  // amount; recording it would leave the session marked as having reset while
  // sending exactly what it sent before, and the mark is what stops the next
  // turn trying again. Where carrying the model's replies is what would leave
  // nothing to drop, a chat of short answers in a full window, they go too.
  const replyCharacters = [
    carriedReplyCharacters(freshStart ? (usable ?? Infinity) : usable),
    0,
  ].find(
    (characters) =>
      sentPartCount(narrowedAt(history, characters, freshStart)) <
      sentPartCount(history),
  );
  if (!newest || replyCharacters === undefined) {
    return undefined;
  }
  const narrowed = narrowedAt(history, replyCharacters, freshStart);

  const mark: SessionMessageDataPart.ContextRolloverDataPart = {
    carriedReplyCharacters: replyCharacters,
    datesRuns: true,
    droppedMessages: history.length - narrowed.length,
    ...(freshStart && { freshStart }),
    keepsStanding: true,
    retainedUserMessages: narrowed.filter(({ role }) => role === "user").length,
    ...(summary !== undefined && {
      summary: summary.summary,
      ...(summary.usage && { summaryUsage: summary.usage }),
    }),
  };
  const saveMark = () =>
    ChatWrites.savePart(
      {
        data: mark,
        metadata: {
          createdAt: new Date(),
          id: StoreId.newPartId(),
          messageId: newest.id,
          sessionId,
        },
        type: "data-contextRollover",
      },
      chatId,
    );

  // A summary is what the turns before the boundary are sent as, so it is
  // written before the boundary, and a summary that could not be written
  // draws none: the session keeps sending its whole history rather than
  // dropping turns with nothing in their place. A boundary that then fails
  // leaves the mark without one, which drops nothing.
  if (summary !== undefined && (await saveMark()).isErr()) {
    return undefined;
  }

  // Before the boundary too, so a message sent as it is drawn reads a window
  // that already has the note, and does not tell memory itself.
  const toldMemory = await withMemoryToldWhole({ chatId, narrowed, sessionId });

  const saveResult = await ChatWrites.rollover({
    after: newest.id,
    chatId,
    sessionId,
    usableTokens: freshStart ? undefined : usable,
    // A new boundary drops the verdicts on the last one; this model's is
    // that it holds, since it was drawn under this window.
    windows:
      usable === undefined
        ? undefined
        : { [model.canonicalId]: { lifted: false, usableTokens: usable } },
  });

  // A boundary we could not record is one that would not survive the next
  // turn, so the session keeps the history it had. The request may well be
  // refused for size, which is the behavior this feature is replacing
  // rather than a regression it introduces.
  if (saveResult.isErr()) {
    return undefined;
  }

  // Without a summary the mark is written here, behind the successful
  // save, so the mark in the transcript and the boundary assembly reads are
  // recorded together or not at all. A failed part leaves the rollover
  // itself intact: the session is still correct, it is only undrawn.
  if (summary === undefined) {
    await saveMark();
  }
  // A failed summary's wait counts turns in a window this one replaces.
  failedSummaryAt.delete(sessionId);
  return {
    boundary: newest.id,
    mark,
    narrowed: toldMemory,
  };
}

/**
 * The window with the whole of memory told on its newest user message, for
 * a session whose rollover cuts the whole note it was told: the person's
 * older messages are carried without their memory notes (`typedOnly`), so
 * what memory holds would otherwise go unsaid until the next message, or for
 * good in a task, and a note of changes on the newest one would be all the
 * model heard. Saved,
 * so every request in the window sends it, and the next message's note is
 * measured from it (`partsInWindow`).
 */
async function withMemoryToldWhole({
  chatId,
  narrowed,
  sessionId,
}: {
  chatId: ChatId;
  narrowed: SessionMessage.WithParts[];
  sessionId: StoreId.Session;
}): Promise<SessionMessage.WithParts[]> {
  const index = narrowed.findLastIndex((message) => message.role === "user");
  const newestUser = narrowed[index];
  if (
    newestUser === undefined ||
    newestUser.parts.some(
      (part) => part.type === "data-memory" && part.data.tells === "whole",
    )
  ) {
    return narrowed;
  }
  // Worked out from no history, it is the whole of memory, or nothing for
  // a memory that is empty.
  const part = await createMemoryPart({
    createdAt: new Date(),
    history: ownHistory([]),
    messageId: newestUser.id,
    sessionId,
  });
  if (part === undefined || (await ChatWrites.savePart(part, chatId)).isErr()) {
    return narrowed;
  }
  return narrowed.with(index, {
    ...newestUser,
    parts: [...newestUser.parts, part],
  });
}

/** What a read-only request would first record, and so refuses to build. */
export class WouldRecord extends Error {
  constructor(
    readonly what:
      | "checklistTicks"
      | "clearing"
      | "modelAnswered"
      | "modelChange"
      | "rollover",
  ) {
    super(`The request would record ${WOULD_RECORD_NAMES[what]}.`);
  }
}

const WOULD_RECORD_NAMES: Record<WouldRecord["what"], string> = {
  checklistTicks: "checklist ticks",
  clearing: "a clearing",
  modelAnswered: "which model answered",
  modelChange: "a model change",
  rollover: "a rollover",
};

export async function prepareModelMessages({
  agent,
  model,
  onNote,
  onRead,
  services,
  sessionId,
  signal,
  chatId,
  readOnly = false,
  summarize,
}: {
  agent: AnyAgent;
  model: AIGatewayModel.Type;
  /** Called with each note a user turn of the request carries. */
  onNote?: SessionMessage.ModelNoteOptions["onNote"];
  /**
   * Called as the history is read, with the messages the request is built
   * from, and again each time it is built over from a later reading, such as
   * after a summary that took a while to write.
   */
  onRead?: (ids: ReadonlySet<StoreId.Message>) => void;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  chatId: ChatId;
  /**
   * Builds the request from what is stored and records nothing, for a side
   * call made from a turn's request: when this request would first record a
   * model change, a rollover or a clearing, it is an error instead, since
   * that turn is the next one the person starts; a rollover verdict still to
   * be recorded is left undecided, as one that fails to save is.
   */
  readOnly?: boolean;
  /**
   * Asks the model for a summary of the conversation in `messages`, the
   * request as it would be sent, for a rollover taken before the request
   * reaches its clearing step (the price step or the usable window).
   * Undefined, or no summary, and none is taken.
   */
  summarize?: (messages: ModelMessage[]) => Promise<
    | {
        summary: string;
        usage: SessionMessageDataPart.ContextRolloverDataPart["summaryUsage"];
      }
    | undefined
  >;
}): Promise<Result<ModelMessage[], unknown>> {
  const contextLength = effectiveContextLength(model);
  const { autoCompactTokenLimit } = model;
  const usable = usableContextTokens(
    contextLength,
    undefined,
    autoCompactTokenLimit,
  );

  // The window this task is actually running in, read before anything is
  // measured, because occupancy has to come from turns inside the current
  // window: a reported count from before a reset describes a request that is no
  // longer being sent, and taking it at face value would roll the session over
  // again on every turn, eating another slice of history each time. Whether a
  // boundary holds for this model is decided the first time it is asked and
  // recorded with the boundary, so every request after reads the same answer
  // whatever this process knows of the window then (`rolloverWindowDecision`).
  const session = await withRolloverDecision({
    chatId,
    model: model.canonicalId,
    readOnly,
    session: await ChatReads.session({ chatId, sessionId }).unwrapOr(undefined),
    usable,
  });

  const messageResults = await ChatReads.history({ chatId, sessionId });

  // Every failure is re-wrapped rather than returned as it came. A neverthrow
  // `Err` carries the success type of the result it came from, so passing the
  // store's along would leave this function's success type a union of model
  // messages and stored ones, and a caller free to read the wrong shape.
  if (messageResults.isErr()) {
    return err(messageResults.error);
  }
  const history = messageResults.value;
  const { messages } = history;
  onRead?.(new Set(messages.map((message) => message.id)));
  // Read before failed replies are dropped below, since a refusal is recorded
  // on the reply that failed.
  const refusedMedia = standingRefusals(messages);
  const modelHere = modelAsRefused(model, messages);

  const storedNonContextMessages = withoutLateWords(
    messages.filter((message) => message.role !== "session-context"),
    await ChatReads.writers({ chatId }).unwrapOr(undefined),
  );

  // Recorded before anything is measured or reset, so the transcript says the
  // model moved even on a turn that then fails. Attached to the newest message
  // the task has, which is the turn the new model is about to answer, and to
  // this request's copy of it too, so the model is told on the turn it starts
  // answering rather than one turn late.
  const modelChange = modelChangeSincePreviousTurn({
    messages: storedNonContextMessages,
    model,
  });
  const newestMessage = storedNonContextMessages.at(-1);
  let modelChangePart: SessionMessagePart.DataPart | undefined;

  if (
    modelChange &&
    newestMessage &&
    !newestMessage.parts.some((part) => part.type === "data-modelChange")
  ) {
    if (readOnly) {
      return err(new WouldRecord("modelChange"));
    }
    modelChangePart = {
      data: modelChange,
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId: newestMessage.id,
        sessionId,
      },
      type: "data-modelChange",
    };
    await ChatWrites.savePart(modelChangePart, chatId);
  }

  // Which model wrote the last reply, on the turn after it and never on the
  // turn of a switch, where two notes about two models would be read as one.
  const answered =
    modelChange === undefined &&
    newestMessage?.role === "user" &&
    !newestMessage.parts.some(
      (part) =>
        part.type === "data-modelAnswered" || part.type === "data-modelChange",
    )
      ? modelAnsweredSinceTold({ messages: storedNonContextMessages, model })
      : undefined;
  let modelAnsweredPart: SessionMessagePart.DataPart | undefined;
  if (answered && newestMessage) {
    if (readOnly) {
      return err(new WouldRecord("modelAnswered"));
    }
    modelAnsweredPart = {
      data: answered,
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId: newestMessage.id,
        sessionId,
      },
      type: "data-modelAnswered",
    };
    await ChatWrites.savePart(modelAnsweredPart, chatId);
  }

  // What the person ticked in the replies' checklists since the session was
  // last told, on the message they sent after.
  const ticked =
    newestMessage?.role === "user" &&
    !newestMessage.parts.some((part) => part.type === "data-checklistTicks")
      ? checklistTicksSinceTold({
          messages: storedNonContextMessages,
          ticks: await ChatReads.ticks({ chatId, sessionId }).unwrapOr([]),
        })
      : undefined;
  let checklistTicksPart: SessionMessagePart.DataPart | undefined;
  if (ticked && newestMessage) {
    if (readOnly) {
      return err(new WouldRecord("checklistTicks"));
    }
    checklistTicksPart = {
      data: ticked,
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId: newestMessage.id,
        sessionId,
      },
      type: "data-checklistTicks",
    };
    await ChatWrites.savePart(checklistTicksPart, chatId);
  }

  const recorded = sift([
    modelChangePart,
    modelAnsweredPart,
    checklistTicksPart,
  ]);
  const allNonContextMessages =
    recorded.length === 0
      ? storedNonContextMessages
      : storedNonContextMessages.map((message) =>
          message === newestMessage
            ? { ...message, parts: [...message.parts, ...recorded] }
            : message,
        );

  // A boundary drawn when a smaller model ran out stops narrowing the history
  // once a model with room for it is the one being asked, as recorded above.
  const sent = modelWindow({
    messages: allNonContextMessages,
    model: model.canonicalId,
    session,
  });
  let rolledOverAfterMessageId = sent.after;
  let nonContextMessages = sent.messages;
  let mark = rolloverMark(allNonContextMessages, rolledOverAfterMessageId);

  // A rollover spends history, so the verdict it acts on has to be a count this
  // model reported. On the first turn after a switch the newest count came from
  // the model before it, measured by a different tokenizer against a different
  // window, and a roomy model's count held against a smaller one's window reads
  // as exhausted whether or not it is. So it is not enough to reset on, and
  // neither is a count from before a clearing, which describes a request no
  // longer being sent. One turn later the current model has reported its own
  // count and the ordinary path applies.
  //
  // Unless the provider refused the request for size, which is the case the
  // deferral cannot survive on its own: a refused turn reports no usage, so the
  // next turn reads the same carried-over count, defers again, and sends the
  // same oversized request forever. A refusal is also the only evidence of a
  // ceiling that a model with no reported window ever produces, and it is
  // bounded to one reset per refusal for the reason given where it is read.
  //
  // Read from the messages inside the current window, like occupancy and for
  // the same reason: a refusal an earlier reset already answered sits before
  // that boundary, and reading past it would reset the session again on every
  // turn over a request nothing is sending any more.
  //
  // Held against the whole window rather than the provider's working limit
  // below it (`autoCompactTokenLimit`): a history past the limit alone, as one
  // brought from a model that allows more, is still one this model can read,
  // so there it is cleared or summarized like any other near its step.
  const occupancy = occupancyOf(nonContextMessages, model);
  const wholeWindow = usableContextTokens(contextLength);
  const filledTheWindow =
    wholeWindow !== undefined &&
    occupancy?.modelId === model.canonicalId &&
    occupancy.tokens >= wholeWindow &&
    measuredSinceClearing(nonContextMessages);
  const refusedForSize = contextOverflowNeedsRollover(nonContextMessages);
  const builtUp = messagesSinceRollover({
    messages: allNonContextMessages,
    rolledOverAfterMessageId,
  });
  const startsFresh = runStartsFresh({
    messages: builtUp,
    tokens: occupancy?.tokens,
  });

  if (
    startsFresh ||
    ((filledTheWindow || refusedForSize) &&
      contextRolloverWouldReclaim(builtUp)) ||
    (refusedForSize &&
      refusalMayCutEarly(builtUp) &&
      sentReplyCharacters(
        narrowedAt(
          allNonContextMessages,
          carriedReplyCharacters(usable),
          false,
        ),
      ) < sentReplyCharacters(nonContextMessages))
  ) {
    if (readOnly) {
      return err(new WouldRecord("rollover"));
    }
    // Reset here rather than after assembling, so the request this call is
    // building is the smaller one, and the task continues in the same session
    // rather than failing the turn.
    const summary = startsFresh ? mark?.summary : undefined;
    const rolled = await recordRollover({
      chatId,
      freshStart: startsFresh,
      history: allNonContextMessages,
      model,
      sessionId,
      summary: summary === undefined ? undefined : { summary },
      usable,
    });
    if (rolled !== undefined) {
      rolledOverAfterMessageId = rolled.boundary;
      nonContextMessages = rolled.narrowed;
      mark = rolled.mark;
    }
  }

  // The bytes the calls returned, read back once the window is final and for
  // exactly what it sends: a carried step (`carriedStep`) sends results from
  // the boundary message itself.
  const withBytes = await ChatReads.withBytes({
    chatId,
    messages: nonContextMessages,
  });
  if (withBytes.isErr()) {
    return err(withBytes.error);
  }
  nonContextMessages = await withRequestNotes({
    after: rolledOverAfterMessageId,
    chatId,
    messages: withBytes.value,
    sessionId,
  });

  // The front of every request, written once and read back verbatim; see
  // `session-baseline.ts` for the few times it is written again.
  const baselineResult = await sessionBaseline({
    agent,
    chatId,
    history,
    model,
    rolledOverAfterMessageId,
    services,
    sessionId,
  });
  if (baselineResult.isErr()) {
    return err(baselineResult.error);
  }
  const contextMessages = baselineResult.value;
  const ownIds = new Set(history.own.map((message) => message.id));

  const orderedMessages = dropUnsent([
    // ulid sorts oldest to newest
    ...alphabetical(contextMessages, (message) => message.id),
    // In the history's own order, which is not the ids' where a message was
    // asked of two computers (`inRunOrder`).
    ...withSwitchesOnUserTurns(nonContextMessages),
  ]);

  const portableMessagesResult = removeCrossModelReasoningDetails({
    messages: orderedMessages,
    model,
  });

  // Including all tools so they can run their toModelOutput even if they are
  // not used in this session
  const modelMessages = await SessionMessage.toModelMessages(
    markRepeatSearchSources(
      searchesAsOurOwn(
        withoutWithheldNotes(portableMessagesResult.messages),
        model,
      ),
      toolResultsClearedThrough(nonContextMessages),
    ),
    TOOLS_FOR_MODEL_OUTPUT,
    {
      attachmentsDir: shellPath(chatAttachmentsDir(chatDir(chatId))),
      cardStates: messageCardStates(history),
      chatsCopy: shellChatsCopy(),
      ...(onNote && { onNote }),
      onOtherComputer: await callsLeftElsewhere(chatId, nonContextMessages),
      pictures: await attachedPictures({
        after: rolledOverAfterMessageId,
        chatId,
        messages: nonContextMessages,
        model: modelHere,
      }),
      shellPath,
      workspaceRoot: workspacePlaces().rootDir,
    },
  );

  // Sized from what each result is sent as, before any of it is filtered or
  // resized, so the bytes a clearing replaces are the ones it measured.
  const cleared = await clearOldToolResults({
    chatId,
    messages: nonContextMessages,
    model,
    modelMessages,
    readOnly,
    sent: portableMessagesResult.messages,
    sessionId,
    usableTokens: usable,
  });
  if (cleared === undefined) {
    return err(new WouldRecord("clearing"));
  }
  // The request was converted under the clearing before this one: which
  // repeated search excerpts are sent as pointers, and so what each
  // placeholder measures, follow the clearing in force. Built again under
  // the one just recorded, it is the request every later one sends.
  if (cleared.recorded) {
    return prepareModelMessages({
      agent,
      chatId,
      model,
      onNote,
      onRead,
      services,
      sessionId,
      signal,
      summarize,
    });
  }

  // The step the window carries across the boundary, when it carries one
  // (`carriedStepId`).
  const carriedId = carriedStepId(
    allNonContextMessages,
    rolledOverAfterMessageId,
  );
  const carried =
    carriedId === undefined
      ? undefined
      : nonContextMessages.find(
          (message) => message.id === carriedId && message.role === "assistant",
        );

  const nonEmptyModelMessages = withCarriedResultsCapped({
    carried,
    modelMessages: cleared.messages,
  }).filter(
    (message) => message.content.length > 0 || Boolean(message.providerOptions),
  );

  // AI SDK requires system messages to be first for some providers
  const modelMessagesWithSystemFirst = nonEmptyModelMessages.sort((a, b) =>
    a.role === "system" ? -1 : b.role === "system" ? 1 : 0,
  );

  const splitMessages = splitMultipartToolResults({
    messages: modelMessagesWithSystemFirst,
    model,
  });

  const filteredMessages = await filterUnsupportedMedia({
    messages: splitMessages,
    model: modelHere,
  });

  // After filtering, so we never spend a resize on an image this model was
  // going to have stripped anyway; before cache control, because the cache
  // breakpoints have to be placed over the bytes we actually send.
  const normalizedMessages = await normalizeModelImages({
    messages: filteredMessages,
    renderedIn: chatDir(chatId),
    signal,
  });

  // After resizing, because a refusal names the bytes that were sent.
  const acceptedMessages = await dropRefusedMedia(
    normalizedMessages,
    refusedMedia,
  );

  // After resizing, so the size budget counts the bytes actually sent.
  const limitedMessages = await limitModelMedia(acceptedMessages);

  const cachedModelMessages = addCacheControlToMessages({
    keptThroughCall: firstClearedThroughCall(nonContextMessages),
    messages: await sanitizeModelText(limitedMessages),
    model,
  });

  const preparedMessages = normalizeToolCallIds({
    messages: cachedModelMessages,
    model,
  });

  // The notices go after everything stored, and each stays where it was first
  // said: recorded on the reply this request produces, it is said again just
  // before that reply on every later request, so the prefix a provider caches
  // and a thinking block is signed over never loses it.
  //
  // A history with messages before the boundary in force is one it was placed
  // in, which is the same test whether the boundary was recorded a moment ago
  // in this call or on an earlier turn. A boundary naming a message this
  // session no longer has drops nothing, and correctly says nothing here.
  //
  // Said once per boundary: the window holds only notes said after the
  // boundary in force (`withRequestNotes`), so one already in it was said
  // under this boundary and its summary. The notes it hands back are the
  // ones there when the window began; the agent's later edits to them are
  // its own and already in front of it, and every copy said stays in the
  // window, so one per edit would fill it again.
  const sinceRollover = messagesSinceRollover({
    messages: allNonContextMessages,
    rolledOverAfterMessageId,
  });
  if (
    sinceRollover.length < allNonContextMessages.length &&
    lastSaid(orderedMessages, "rollover", ownIds) === undefined
  ) {
    await makeHandoffNotesFolder(chatId);
    const carriedReplies = nonContextMessages.filter(
      (message) =>
        message.role === "assistant" &&
        message.id !== carriedId &&
        !sinceRollover.some(({ id }) => id === message.id),
    );
    preparedMessages.push(
      requestNote(
        "rollover",
        contextRolloverNotice(
          await readHandoffNotes(chatId, sessionId),
          agentHandoffNotesPath(chatId, sessionId),
          mark,
          {
            lastRun: carriedReplies.some((message) =>
              message.parts.some(isToolPart),
            ),
            replies: carriedReplies.length > 0,
            step: carried !== undefined,
          },
        ),
      ),
    );
  }

  // Near the clearing step (the price step or the usable window, whichever is
  // smaller) with nothing left worth clearing: the model writes a
  // summary of the conversation from this very request, so it reads the
  // prefix from cache, and the session rolls over onto it before the request
  // crosses the step. The request is then built again, from the boundary.
  // After the rollover notice, so a summary written after an earlier one is
  // written from it.
  const turns = sinceRollover.filter(
    (message) => message.role === "assistant",
  ).length;
  if (
    summarize !== undefined &&
    cleared.summaryDue &&
    contextRolloverWouldReclaim(sinceRollover) &&
    turns >= (failedSummaryAt.get(sessionId) ?? 0) + SUMMARY_RETRY_TURNS
  ) {
    // Marked from the moment the summary is asked for until the rollover is
    // written or it came to nothing, so the chat's working line says so for
    // the seconds it takes.
    const rolled = await whileSummarizing(
      { chatId, messageId: allNonContextMessages.at(-1)?.id, sessionId },
      async () => {
        const summary = await summarize(preparedMessages);
        return (
          summary !== undefined &&
          (await recordRollover({
            chatId,
            history: allNonContextMessages,
            model,
            sessionId,
            summary,
            usable,
          })) !== undefined
        );
      },
    );
    if (rolled) {
      return prepareModelMessages({
        agent,
        chatId,
        model,
        onNote,
        onRead,
        services,
        sessionId,
        signal,
      });
    }
    // A Stop while it was written is no failed summary, so the next turn
    // asks again.
    if (!signal.aborted) {
      failedSummaryAt.set(sessionId, turns);
    }
  }

  const now = getCurrentDate();
  const lateRun = await lateRunNoteDue({ chatId, now, own: history.own });
  if (
    lateRun !== undefined &&
    lastSaid(orderedMessages, "late-run", ownIds)?.status !== lateRun.status
  ) {
    preparedMessages.push(
      requestNote("late-run", lateRun.text, lateRun.status),
    );
  }

  const time = await timeNoticeDue({
    chatId,
    messages: allNonContextMessages,
    now,
    own: history.own,
  });
  if (
    time !== undefined &&
    lastSaid(orderedMessages, "time", ownIds)?.status !== time.status
  ) {
    preparedMessages.push(requestNote("time", time.text, time.status));
  }

  return ok(preparedMessages);
}

/**
 * The pictures the window's messages show the model, by stored path, for a
 * model that takes images. Of the messages carried across a rollover only the
 * newest from the person keeps its own; the others are named by path, so
 * pictures do not follow a chat through every window it has. Measured from the
 * boundary, so a later message never changes what an earlier one is sent as.
 */
async function attachedPictures({
  after,
  chatId,
  messages,
  model,
}: {
  after: StoreId.Message | undefined;
  chatId: ChatId;
  messages: readonly SessionMessage.WithParts[];
  model: AIGatewayModel.Type;
}): Promise<Map<string, string>> {
  const pictures = new Map<string, string>();
  if (!model.features.includes("inputImage")) {
    return pictures;
  }
  const isCarried = (message: SessionMessage.WithParts) =>
    after !== undefined && message.id <= after;
  // The app's own notes to the agent are user messages too, with neither
  // words nor files.
  const newestCarried = messages.findLast(
    (message) =>
      message.role === "user" &&
      isCarried(message) &&
      message.parts.some(
        (part) => part.type === "text" || part.type === "data-attachments",
      ),
  );
  const folder = chatDir(chatId);
  for (const message of messages) {
    if (isCarried(message) && message !== newestCarried) {
      continue;
    }
    for (const part of message.parts) {
      if (part.type !== "data-attachments") {
        continue;
      }
      for (const { filePath, shown } of part.data.files) {
        const url =
          shown &&
          (await pictureUrl({
            file: path.join(folder, filePath),
            folder,
          }).catch(() => undefined));
        if (url !== undefined) {
          pictures.set(filePath, url);
        }
      }
    }
  }
  return pictures;
}

/**
 * A picture in one of the app's own folders as a `data:` URL, or undefined for
 * a file that is no longer one.
 */
async function pictureUrl(given: {
  file: string;
  folder: string;
}): Promise<string | undefined> {
  const handle = await openOwnFileToRead(given);
  try {
    const bytes = await handle.readFile();
    const mediaType = measureImage(bytes)?.mediaType;
    return mediaType && `data:${mediaType};base64,${bytes.toString("base64")}`;
  } finally {
    await handle.close();
  }
}

/**
 * The computer each message with a call left unanswered was written on, by
 * its name, for those another computer wrote.
 */
async function callsLeftElsewhere(
  chatId: ChatId,
  messages: readonly SessionMessage.WithParts[],
): Promise<ReadonlyMap<StoreId.Message, string>> {
  const left = messages.filter((message) =>
    message.parts.some(
      (part) =>
        isToolPart(part) &&
        (part.state === "input-available" || part.state === "input-streaming"),
    ),
  );
  if (left.length === 0) {
    return new Map();
  }
  const writers = await ChatReads.writers({ chatId });
  const here = thisDevice();
  const elsewhere = left.flatMap(({ id }) => {
    const device = writers.isOk() ? writers.value.get(id) : undefined;
    return device === undefined || device === here ? [] : [{ device, id }];
  });
  if (elsewhere.length === 0) {
    return new Map();
  }
  const computers = await listComputers();
  return new Map(
    elsewhere.map(({ device, id }) => [
      id,
      computers.find((each) => each.device === device)?.name ??
        "another computer",
    ]),
  );
}
