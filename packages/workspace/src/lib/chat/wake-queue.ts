import {
  AIGatewayModelURI,
  AIGatewayTypedError,
} from "@instrument-org/ai-gateway";
import { SYNTHETIC_MODEL_ID } from "@instrument-org/shared";
import ms from "ms";
import { setTimeout as sleep } from "node:timers/promises";

import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type Stopper } from "../../schemas/stop-notice";
import { StoreId } from "../../schemas/store-id";
import { ChatWrites } from "../chat-writes";
import { untoldCardEdits, viewingWithEdits } from "../card-edits-part";
import { changesSinceTold } from "../changes-since-told";
import { chatModelChoice, readChatModelURI } from "../chat-settings";
import { classifyProviderError } from "../classify-provider-error";
import { describeErrorCause } from "../describe-error-cause";
import { recordChanged } from "../record-changes";
import { ownHistory, type SessionHistory } from "../records/fold";
import { resolveChat, sessionOfChat } from "../record-folders";
import { ChatReads } from "../chat-reads";
import { findModel } from "../model-access/find-model";
import { report } from "../reporter";
import { layoutParts } from "../group-layout-parts";
import { layoutNow } from "./window-tab";
import { isWorking } from "./activity";
import { openQuestions } from "./open-asks";
import { turnsElsewhereOver } from "./open-elsewhere";
import { type WorkspaceServices } from "../workspace-services";
import { type Workspace } from "../workspace";
import { type ModelAccess } from "../model-access/model-access";
import { goesUnsaid } from "../state-notes";
import { workspaceInstructionsParts } from "../workspace-instructions";

/**
 * The parts the app writes that start a session's turn: all it authors but
 * the note a branch's copied history ends on.
 */
type WakeName = Exclude<
  SessionMessageDataPart.NameWith<{ author: "app" }>,
  "branchedFrom" | "openedByApp"
>;

/** What a wake carries: the part that starts the session's turn. */
export type WakePart = {
  [N in WakeName]: {
    data: SessionMessageDataPart.DataParts[N];
    type: `data-${N}`;
  };
}[WakeName];

/**
 * The waits between lookups of a chat's model before a wake gives up on
 * starting its turn, about two minutes in all.
 */
const WAKE_MODEL_RETRY_DELAYS_MS = [
  ms("2 seconds"),
  ms("5 seconds"),
  ms("15 seconds"),
  ms("30 seconds"),
  ms("1 minute"),
];

/** One wake of a session, as its source hands it over. */
export interface Wake {
  chatId: ChatId;
  /** How long it waits for more of the same before it goes; none goes at once. */
  debounceMs?: number;
  /**
   * Wakes of the session under the same key wait out one debounce together;
   * a wake with none is its own.
   */
  key?: string;
  /**
   * How a wake joins the one waiting under its key, both given as parts:
   * the part they go as, or none to leave the waiting one as it is, its
   * debounce included. Without it the newer takes the waiting one's place.
   */
  merge?: (waiting: WakePart, next: WakePart) => WakePart | undefined;
  /**
   * The part, or how to read it once the debounce is over, in the same
   * synchronous run that counts the wake as delivering: none when there is
   * no news left to tell.
   */
  part: (() => WakePart | undefined) | WakePart;
  /**
   * Only to a session at rest: one with a turn running when the debounce is
   * over holds the wake until that turn's end, and it waits again from there.
   */
  restingOnly?: boolean;
  /** What the turn is started on, and what its note reads the tabs, the apps and the computer from. */
  services: WorkspaceServices;
  /** The session to wake: a task's, else the chat's own. */
  sessionId?: StoreId.Session;
  /** Whether it still has news to start a turn with while it waits; counted as on its way only then. */
  stillNews?: () => boolean;
}

/** A wake waiting under its key: out its debounce, or for its session's turn to end. */
interface Waiting {
  release: () => void;
  settle: () => void;
  settled: Promise<void>;
  timer?: NodeJS.Timeout;
  wake: Wake;
}

/** Something of a chat's counted toward a wake being on its way. */
interface OnItsWay {
  /** Whether it still has news to start a turn with; counted as long as it has none to ask. */
  stillNews?: () => boolean;
}

/** What each chat has counted toward a wake on its way. */
const onItsWay = new Map<ChatId, Set<OnItsWay>>();

/** The wakes waiting, by chat, session and key. */
const waiting = new Map<string, Waiting>();

/** The wakes held for a turn to end, by chat and session, each by its key in `waiting`. */
const held = new Map<string, Set<string>>();

let hearingTurnEnds = false;

/**
 * Wakes a session with a part, through one delivery every source shares:
 * the debounce, the chat still being there, a turn running in a session
 * that takes wakes only at rest, the part read once the wait is over, the
 * note written, the chat's model looked up with retries, and the turn
 * started, or a failed turn written where no model is found. A session with a turn going hears the wake at its next step.
 *
 * Settles once the wake has been delivered or dropped. One that goes at once
 * rejects with what went wrong for its caller; a debounced one, whose wait
 * may have taken in several callers' news, reports it instead.
 */
export function enqueueWake(wake: Wake): Promise<void> {
  const key = waitingKey(wake);
  const existing = waiting.get(key);
  if (existing) {
    if (existing.timer === undefined) {
      // Held for its session's turn to end, which reads the part again then.
      return existing.settled;
    }
    const merged = mergedPart(existing.wake, wake);
    if (merged === undefined) {
      return existing.settled;
    }
    clearTimeout(existing.timer);
    existing.wake = { ...wake, part: merged };
    existing.timer = debounce(key, wake.debounceMs);
    return existing.settled;
  }
  if (!wake.debounceMs) {
    return deliver(wake, readPart(wake));
  }
  let settle = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const entry: Waiting = {
    release: countOnItsWay(wake.chatId, { stillNews: wake.stillNews }),
    settle,
    settled,
    wake,
  };
  waiting.set(key, entry);
  entry.timer = debounce(key, wake.debounceMs);
  return settled;
}

/**
 * Rewrites what the wake waiting under a key goes as, or takes that wake back
 * where `revise` leaves nothing to tell. One whose part is read only at its
 * delivery is left alone, and so is one already being delivered.
 */
export function reviseWaitingWake(
  wake: Pick<Wake, "chatId" | "key" | "sessionId">,
  revise: (part: WakePart) => WakePart | undefined,
): void {
  const key = waitingKey(wake);
  const entry = waiting.get(key);
  if (!entry || typeof entry.wake.part === "function") {
    return;
  }
  const part = revise(entry.wake.part);
  if (part) {
    entry.wake = { ...entry.wake, part };
    return;
  }
  clearTimeout(entry.timer);
  waiting.delete(key);
  entry.release();
  entry.settle();
}

/**
 * Counts toward the chat's wake being on its way until the returned
 * release is called, which is safe to call twice: what a source holds
 * while it works out whether there is news to wake with at all.
 */
export function holdWake(chatId: ChatId): () => void {
  return countOnItsWay(chatId);
}

/**
 * Whether a wake is on its way to start a turn in one of the chat's
 * sessions: waiting out a debounce with news still to tell, or between that
 * and reaching its session, which writes its note first and may then spend
 * a while finding the chat's model. The chat is still at work all that
 * time: something of it has moved, and its agent has not started on the
 * news yet. One held for a turn to end is not, since that turn is.
 */
export function hasWakeOnItsWay(chatId: ChatId): boolean {
  for (const entry of onItsWay.get(chatId) ?? []) {
    if (entry.stillNews?.() ?? true) {
      return true;
    }
  }
  return false;
}

/** The chats with a wake on its way (`hasWakeOnItsWay`). */
export function chatsWithWakeOnItsWay(): ChatId[] {
  return [...onItsWay.keys()].filter((chatId) => hasWakeOnItsWay(chatId));
}

/**
 * Counts something toward the chat's wake being on its way until the
 * returned release is called, which is safe to call twice. The chat's row
 * is read again whenever that moves whether a wake is on its way: a wake
 * that never reached its session leaves the chat as it was, which nothing
 * else would say.
 */
function countOnItsWay(chatId: ChatId, entry: OnItsWay = {}): () => void {
  const before = hasWakeOnItsWay(chatId);
  const entries = onItsWay.get(chatId) ?? new Set();
  entries.add(entry);
  onItsWay.set(chatId, entries);
  if (!before && hasWakeOnItsWay(chatId)) {
    recordChanged(chatId, "agent");
  }
  return () => {
    if (!entries.delete(entry)) {
      return;
    }
    if (entries.size === 0 && onItsWay.get(chatId) === entries) {
      onItsWay.delete(chatId);
    }
    // Its news can go stale before this with nothing said, so the row may
    // still read as at work.
    if (!hasWakeOnItsWay(chatId)) {
      recordChanged(chatId, "agent");
    }
  };
}

function waitingKey({
  chatId,
  key,
  sessionId,
}: Pick<Wake, "chatId" | "key" | "sessionId">): string {
  return JSON.stringify([
    chatId,
    sessionId ?? null,
    key ?? StoreId.newMessageId(),
  ]);
}

function sessionKey(chatId: ChatId, sessionId: StoreId.Session): string {
  return JSON.stringify([chatId, sessionId]);
}

/** The part two wakes under one key go as, or none to leave the waiting one be. */
function mergedPart(waitingWake: Wake, next: Wake) {
  const { merge } = next;
  if (
    merge === undefined ||
    typeof waitingWake.part === "function" ||
    typeof next.part === "function"
  ) {
    return next.part;
  }
  return merge(waitingWake.part, next.part);
}

function readPart(wake: Wake): WakePart | undefined {
  return typeof wake.part === "function" ? wake.part() : wake.part;
}

/**
 * Starts the wait of the wake under `key`, which keeps no process running
 * on its own.
 */
function debounce(key: string, delayMs: number | undefined): NodeJS.Timeout {
  const timer = setTimeout(() => {
    fire(key);
  }, delayMs);
  timer.unref();
  return timer;
}

/** The debounce of the wake under `key` is over. */
function fire(key: string) {
  const entry = waiting.get(key);
  if (!entry) {
    return;
  }
  const { wake } = entry;
  entry.timer = undefined;
  const chatId = resolveChat(wake.chatId);
  const sessionId = chatId && (wake.sessionId ?? sessionOfChat(chatId));
  if (
    sessionId &&
    wake.restingOnly &&
    isWorking(wake.services.workspace, wake.chatId, sessionId)
  ) {
    hold(key, sessionKey(wake.chatId, sessionId));
    entry.release();
    return;
  }
  waiting.delete(key);
  // Counted for its delivery before the wait lets go, in the same run the
  // part is read in, so the chat never reads as having nothing on its way
  // in between, and news read as told is never left uncounted.
  const delivered = sessionId
    ? deliver(wake, readPart(wake))
    : Promise.resolve();
  entry.release();
  delivered
    .catch((error: unknown) => {
      report(error);
    })
    .finally(entry.settle);
}

/** Holds the wake under `key` until its session's turn ends. */
function hold(key: string, session: string) {
  const keys = held.get(session) ?? new Set();
  keys.add(key);
  held.set(session, keys);
  if (hearingTurnEnds) {
    return;
  }
  hearingTurnEnds = true;
  publisher.subscribe("session.done", ({ id, sessionId }) => {
    const ended = sessionKey(id, sessionId);
    const heldThere = held.get(ended);
    held.delete(ended);
    for (const each of heldThere ?? []) {
      wait(each);
    }
  });
}

/** Starts the debounce again for a wake that was held for a turn to end. */
function wait(key: string) {
  const entry = waiting.get(key);
  if (!entry) {
    return;
  }
  entry.release = countOnItsWay(entry.wake.chatId, {
    stillNews: entry.wake.stillNews,
  });
  entry.timer = debounce(key, entry.wake.debounceMs);
}

/**
 * Takes a wake from its part to the turn it starts, counted as on its way
 * from the first synchronous step until the turn has been asked for or the
 * wake has given up. None of it runs for a wake with no news, and none of it
 * for a chat that is gone or has never been messaged.
 */
async function deliver(wake: Wake, part: WakePart | undefined): Promise<void> {
  const chatId = resolveChat(wake.chatId);
  const sessionId = chatId && (wake.sessionId ?? sessionOfChat(chatId));
  if (!part || !chatId || !sessionId) {
    return;
  }
  const release = countOnItsWay(chatId);
  const { models } = wake.services;
  try {
    const modelRead = await readChatModelURI(models, chatId);
    const message = await saveNote(chatId, sessionId, part, {
      services: wake.services,
    });
    // Looked up after the note is written, so a model the chat cannot resolve
    // still leaves the news in the conversation, where the user's next
    // message, or Try again on the failure written after it, carries it to
    // the agent.
    const model = await wakeModel(
      models,
      await wakeModelURI(models, chatId, sessionId, modelRead),
    ).catch(async (error: unknown) => {
      await saveFailedTurn(wake.services.workspace, chatId, sessionId, error, {
        after: message.id,
      });
      throw error;
    });
    // The note is in the chat for a computer already on its turn to read,
    // which this one's turn follows rather than runs beside.
    await turnsElsewhereOver(wake.services.workspace, chatId, sessionId);
    const by = await stopperSince(message, chatId, sessionId);
    if (by) {
      publisher.publish("wake.stopped", { by, id: chatId, sessionId });
      return;
    }
    wake.services.workspace.addMessage({
      id: chatId,
      choice: (await chatModelChoice(chatId)) ?? null,
      message,
      model,
      saved: true,
      sessionId,
    });
  } finally {
    release();
  }
}

/** Who stopped the session after a message was written to it; none where no one did. */
async function stopperSince(
  message: SessionMessage.WithParts,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<Stopper | undefined> {
  const stops = await ChatReads.stops({ chatId, sessionId });
  return stops
    .unwrapOr([])
    .findLast(({ at }) => at >= message.metadata.createdAt)?.by;
}

/** How long a wake waits for the window to read the chat's tab group: a window answers in milliseconds. */
export const WAKE_LAYOUT_TIMEOUT_MS = 1000;

/**
 * Writes a wake's part as a text-less user message in a session, which shows
 * in the conversation at once and reaches the agent with the session's next
 * turn, whatever starts it. A wake that starts a turn gives `services`, which
 * adds the tab group the chat works in when it changed since the log last had
 * it (`layoutParts`): asked of the chat's window then, and left out when there
 * is none or it does not answer within `WAKE_LAYOUT_TIMEOUT_MS`, so the log
 * keeps the last layout it had and the next send carries the group as it
 * stands. With them, a run of the chat's schedule that starts a turn also
 * carries what changed since the session was last told, as a message the
 * person sends does. Every wake carries the message cards the person edited
 * since then, read last, so an edit just before the click that woke it is in it.
 */
export async function saveNote(
  chatId: ChatId,
  sessionId: StoreId.Session,
  part: WakePart,
  {
    services,
  }: {
    /** Given by a wake, whose note also carries the chat's tabs and a run's changes. */
    services?: WorkspaceServices;
  } = {},
): Promise<SessionMessage.UserWithParts> {
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const history = services
    ? await ChatReads.history({ chatId, sessionId }).match(
        (stored) => stored,
        (error) => {
          report(error);
          return ownHistory([]);
        },
      )
    : undefined;
  // A run the person has carry on may have stopped days before.
  const startsRun =
    part.type === "data-scheduledRun" &&
    (part.data.nudge === undefined || part.data.by === "person");
  const message: SessionMessage.UserWithParts = {
    id: messageId,
    metadata: { createdAt, sessionId },
    parts: [
      ...(services && history
        ? await layoutParts({
            chatId,
            createdAt,
            history: history.messages,
            messageId,
            read: await layoutNow(
              services.tabHost,
              chatId,
              WAKE_LAYOUT_TIMEOUT_MS,
            ),
            sessionId,
          })
        : []),
      ...[part, ...(await openQuestionsPart(chatId, sessionId, part))].map(
        (each) => ({
          ...each,
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
        }),
      ),
      // Best-effort: a run starts whether or not these can be read.
      ...(services && history && startsRun
        ? await runNotes({
            chatId,
            createdAt,
            history,
            messageId,
            services,
            sessionId,
          }).catch((error: unknown) => {
            report(error);
            return [];
          })
        : []),
    ],
    role: "user",
  };
  const viewing =
    history &&
    viewingWithEdits(
      undefined,
      await untoldCardEdits({ chatId, history, sessionId }),
    );
  if (viewing) {
    message.parts.push({
      data: viewing,
      metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
      type: "data-viewContext",
    });
  }

  // Written now, so the note shows in the conversation the moment it fires,
  // whatever the chat is in the middle of.
  const written = await ChatWrites.sendMessage(message, chatId);
  if (written.isErr()) {
    throw new Error(written.error.message);
  }
  return written.value;
}

/**
 * What a run of the chat's schedule carries beside its own part, as a
 * message the person sends does: the workspace's instructions and
 * `changesSinceTold`, less the empty pictures that say nothing.
 */
async function runNotes({
  chatId,
  createdAt,
  history,
  messageId,
  services,
  sessionId,
}: {
  chatId: ChatId;
  createdAt: Date;
  history: SessionHistory;
  messageId: StoreId.Message;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
}) {
  const parts = [
    ...(await workspaceInstructionsParts({ createdAt, messageId, sessionId })),
    ...(await changesSinceTold({
      apps: services.apps,
      chatId,
      createdAt,
      history,
      messageId,
      models: services.models,
      services,
      sessionId,
    })),
  ];
  return parts.filter((part) => !goesUnsaid(part, history.messages));
}

/**
 * The chat's questions the person has not answered, beside a note that wakes
 * the chat about something else: what happened may have settled one, which
 * only its agent can tell. None beside an answer to them, beside a note that
 * wakes nobody because more of its tasks work on or one ended on a folder
 * card, in a task, or for one held until the turn asking it is over.
 */
async function openQuestionsPart(
  chatId: ChatId,
  sessionId: StoreId.Session,
  { data, type }: WakePart,
): Promise<
  {
    data: SessionMessageDataPart.OpenQuestionsDataPart;
    type: "data-openQuestions";
  }[]
> {
  if (
    type === "data-questionAnswer" ||
    ("quiet" in data && data.quiet) ||
    sessionId !== sessionOfChat(chatId)
  ) {
    return [];
  }
  const questions = (await openQuestions(chatId)).flatMap((ask) =>
    ask.held || ask.answered ? [] : [{ ask: ask.id, question: ask.question }],
  );
  return questions.length > 0
    ? [{ data: { questions }, type: "data-openQuestions" }]
    : [];
}

/**
 * Ends the turn a wake could not start as a turn that fails ends: an
 * assistant message holding only the error, stored as `llm-request` stores
 * one it has no closer kind for, so the transcript says why nothing answered
 * and offers Try again. Written by the workspace, since no model answered.
 * Its begin and end are written around it, for `opened`, unless a turn of
 * the session is under way here, whose end is its own to write.
 */
export async function saveFailedTurn(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
  error: unknown,
  opened: Parameters<typeof ChatWrites.turnBegan>[2],
): Promise<void> {
  const began = isWorking(workspace, chatId, sessionId)
    ? undefined
    : await ChatWrites.turnBegan(chatId, sessionId, opened);
  const now = new Date();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt: now,
        error: {
          cause: describeErrorCause(error),
          classification: classifyProviderError(error).kind,
          kind: "unknown",
          message:
            error instanceof Error ? error.message : JSON.stringify(error),
          ...((error instanceof AIGatewayTypedError.NotFound ||
            error instanceof AIGatewayTypedError.NotListed) && {
            noModel: true as const,
          }),
        },
        finishedAt: now,
        finishReason: "error",
        modelId: SYNTHETIC_MODEL_ID,
        providerId: "system",
        sessionId,
        synthetic: true,
      },
      parts: [],
      role: "assistant",
    },
    chatId,
  );
  const ended =
    began && (await ChatWrites.turnEnded(chatId, sessionId, "failed"));
  for (const each of [began, written, ended]) {
    if (each?.isErr()) {
      report(each.error);
    }
  }
}

/**
 * The model a wake runs the session's turn on: the chat's `model` setting,
 * read again after each wait in `WAKE_MODEL_RETRY_DELAYS_MS` while the read
 * fails, and where the setting names none, the model the session's newest
 * reply ran on. A failed read and a chat that never had a model each say
 * so, rather than both reading as no model chosen.
 */
async function wakeModelURI(
  models: ModelAccess,
  chatId: ChatId,
  sessionId: StoreId.Session,
  first: Awaited<ReturnType<typeof readChatModelURI>>,
): Promise<
  { error: Error; ok: false } | { modelURI: AIGatewayModelURI.Type; ok: true }
> {
  let read = first;
  for (const delayMs of WAKE_MODEL_RETRY_DELAYS_MS) {
    if (read.isOk()) {
      break;
    }
    await sleep(delayMs);
    read = await readChatModelURI(models, chatId);
  }
  if (read.isErr()) {
    return {
      error: new Error(
        `Couldn’t read this chat’s model: ${read.error.message}`,
        { cause: read.error },
      ),
      ok: false,
    };
  }
  if (read.value) {
    return { modelURI: read.value, ok: true };
  }
  const ranOn = await lastModelOf(chatId, sessionId);
  if (!ranOn) {
    return {
      error: new AIGatewayTypedError.NotFound("The chat has no model chosen"),
      ok: false,
    };
  }
  report(
    new Error(
      `Chat ${chatId} read no model setting at a wake, though its session ran on one; woke it on that model`,
    ),
  );
  return { modelURI: ranOn, ok: true };
}

/** The model the session's newest reply ran on, if any reply recorded one. */
async function lastModelOf(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<AIGatewayModelURI.Type | undefined> {
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    return undefined;
  }
  for (const message of history.value.messages.toReversed()) {
    if (message.role === "assistant" && message.metadata.aiGatewayModel) {
      return message.metadata.aiGatewayModel.uri;
    }
  }
  return undefined;
}

/**
 * The chat's model, asked for again after each wait in
 * `WAKE_MODEL_RETRY_DELAYS_MS` while the lookup fails, since a provider's
 * catalog can leave a model out for a moment and list it again. Throws at
 * once for a chat whose model `wakeModelURI` could not settle.
 */
async function wakeModel(
  models: ModelAccess,
  settled: Awaited<ReturnType<typeof wakeModelURI>>,
) {
  if (!settled.ok) {
    throw settled.error;
  }
  const { modelURI } = settled;
  const lookUp = () => findModel(models, modelURI);
  let result = await lookUp();
  for (const delayMs of WAKE_MODEL_RETRY_DELAYS_MS) {
    if (result.ok) {
      break;
    }
    await sleep(delayMs);
    result = await lookUp();
  }
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}
