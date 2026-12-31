import { type Session } from "../schemas/session";
import { type SessionMessage } from "../schemas/session/message";
import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { isToolPart } from "./is-tool-part";
import { isTypedByUser } from "./typed-by-user";
import {
  sanitizeSurrogates,
  truncateWithoutSplitting,
} from "./sanitize-model-text";

/**
 * The history a task continues from after its context window was reset.
 *
 * A rollover keeps what the user and the model said to each other and
 * discards the model's work, and of every user message but the newest it keeps
 * only the words and what was sent with them, not the notes the app attached
 * (`typedOnly`), but for the newest of each that still stands
 * (`withStandingNotes`) and what a scheduled run still under way was told to
 * do (`runUnderWay`). The user's words are the part that cannot be reconstructed: a
 * constraint given forty turns ago is still binding, and a summary of it is a
 * paraphrase we chose to trust. The model's newest replies stand between them
 * (`carriedReply`), up to a budget, because the user answers what they read:
 * "do the second one" means nothing without the reply it points at.
 *
 * The steps between are dropped, which costs the model's own discovered state
 * and buys two things worth more at this point. The transcript stops growing,
 * and a history with no tool calls in it cannot orphan a tool result, so the
 * pairing that every provider rejects is impossible here rather than defended
 * against. Two steps are the exception, each carried whole, since a tool part
 * holds its call and its result together and carrying the part never splits
 * the pair: the boundary's own when it ended on results (`carriedStep`), and,
 * where a run of the chat's schedule starts fresh, the last run's
 * (`lastRunSteps`).
 *
 * Applied as a view over messages that all remain on disk. Nothing is deleted,
 * so a boundary can be read, shown, or undone later.
 */

/**
 * Characters of user text carried across a rollover.
 *
 * Bounded because the whole point is to produce a history that fits, and an
 * unbounded carry can exceed the window on its own: one pasted file in a user
 * message would roll over into a history just as unsendable as the one it
 * replaced, and the task would reset on every turn without ever moving.
 *
 * Characters rather than tokens on purpose. This is a selection heuristic
 * choosing between messages, where being off by a fraction costs one message at
 * the margin. It is deliberately not the number anything triggers on: those
 * read the provider's reported usage, so the decision to act and the decision
 * about what to keep never disagree about the same units.
 */
const RETAINED_USER_TEXT_CHARACTERS = 40_000;

/** The most characters of the model's own replies carried across a rollover. */
const RETAINED_REPLY_CHARACTERS = 20_000;

/**
 * Characters of that budget the line that dates a run is counted as, so a
 * chat of many short runs is not carried mostly as dates.
 */
const RUN_DATE_CHARACTERS = 200;

/**
 * The share of a window its carried replies may take, at four characters a
 * token, so a small one is not reset into a history that half fills it.
 */
const RETAINED_REPLY_WINDOW_SHARE = 0.1;

/**
 * Characters of the model's replies a rollover carries under a window, decided
 * as its boundary is drawn and kept on its mark. None where the window is
 * unknown: the only sign of its size is that it refused a request.
 */
export function carriedReplyCharacters(usable: number | undefined): number {
  return usable === undefined
    ? 0
    : Math.min(
        RETAINED_REPLY_CHARACTERS,
        Math.floor(usable * 4 * RETAINED_REPLY_WINDOW_SHARE),
      );
}

/**
 * Model turns that must have accumulated before a reset is worth doing.
 *
 * A rollover mostly reclaims assistant turns, so when there are barely any to
 * reclaim it costs a rebuilt prefix and returns nothing. Without this floor a
 * task whose irreducible parts already fill the window resets on every single
 * step: each reset deletes the work the model just did, the model does it
 * again, and the run burns turns making the same discovery forever. That is not
 * a hypothetical failure mode, it is what a window smaller than the system
 * prompt produces, and the symptom is cost rather than an error.
 *
 * The floor is why this is safe to leave on. In a real window the count is far
 * past it long before the budget runs out, so it only ever binds in the case it
 * exists for.
 */
const MIN_ASSISTANT_TURNS_TO_RECLAIM = 4;

export function applyContextRollover({
  freshStart = false,
  messages,
  replyCharacters,
  rolledOverAfterMessageId,
}: {
  /** Whether a boundary being drawn, before it has a mark, is a fresh start's. */
  freshStart?: boolean;
  messages: readonly SessionMessage.WithParts[];
  /**
   * What `carriedReplyCharacters` allows a boundary being drawn, before it has
   * a mark. A drawn one's is read from its mark, and so is whether it dates
   * its runs and keeps what stands (`keepsStanding`), so a window stays as it
   * was first sent whatever a later build would carry.
   */
  replyCharacters?: number;
  rolledOverAfterMessageId: StoreId.Message | undefined;
}): SessionMessage.WithParts[] {
  if (rolledOverAfterMessageId === undefined) {
    return [...messages];
  }

  const boundary = messages.findIndex(
    (message) => message.id === rolledOverAfterMessageId,
  );

  // A boundary naming a message this session no longer has is a boundary we
  // cannot place. Carrying the whole history is the safe reading: it risks the
  // request being too large, which the caller already handles, rather than
  // silently discarding turns the user can still see.
  if (boundary === -1) {
    return [...messages];
  }

  const withinWindow = messages.slice(boundary + 1);
  const beforeCut = messages.slice(0, boundary + 1);
  const stepIndex = carriedStepIndex(messages, boundary);
  const step =
    stepIndex === undefined ? undefined : carriedStep(messages[stepIndex]);
  const mark = markOn(messages[boundary]);
  const keepsStanding =
    replyCharacters !== undefined || mark?.keepsStanding === true;
  const retained = retainNewestUserMessages(beforeCut, keepsStanding);
  const budget = replyCharacters ?? mark?.carriedReplyCharacters ?? 0;
  const { replies, runs } = retainNewestReplies({
    budget,
    datesRuns: replyCharacters !== undefined || mark?.datesRuns === true,
    // A reply with no user message before it answers something no longer
    // there, and some providers refuse a request that opens on one.
    messages: beforeCut.filter(
      (message) => retained[0] !== undefined && message.id >= retained[0].id,
    ),
  });
  const lastRun =
    freshStart || mark?.freshStart ? lastRunSteps(beforeCut, budget) : [];

  const current = runUnderWay(beforeCut);

  // Each where it stood in the conversation. The step comes last, so it is
  // sent whole in place of its words alone, as the newest user message and
  // the run under way are in place of the date a run started on.
  const newest = retained.at(-1);
  const kept = new Map(
    [
      ...retained,
      ...replies,
      ...runs,
      ...lastRun,
      ...(current ? [current] : []),
      ...(newest ? [newest] : []),
      ...(step ? [step] : []),
    ].map((message) => [message.id, message]),
  );
  return [
    ...(keepsStanding
      ? withStandingNotes(beforeCut, kept)
      : beforeCut.flatMap((message) => kept.get(message.id) ?? [])),
    ...withinWindow,
  ];
}

/**
 * The messages sent whole: those after the boundary in force, or all of them
 * when there is none or it names a message this session no longer has.
 */
export function messagesSinceRollover({
  messages,
  rolledOverAfterMessageId,
}: {
  messages: readonly SessionMessage.WithParts[];
  rolledOverAfterMessageId: StoreId.Message | undefined;
}): SessionMessage.WithParts[] {
  return messages.slice(
    messages.findIndex((message) => message.id === rolledOverAfterMessageId) +
      1,
  );
}

/**
 * How many parts of the messages a request may send, to tell whether a
 * rollover drops anything: a carried reply is a message still, with its steps
 * gone. A reply that failed before it said or called something has none.
 */
export function sentPartCount(
  messages: readonly SessionMessage.WithParts[],
): number {
  return messages.reduce(
    (total, message) =>
      total +
      (message.role === "assistant"
        ? message.parts.filter(isSentReplyPart).length
        : message.parts.length),
    0,
  );
}

/**
 * Characters of the model's own turns a request may send, by what each part
 * said, called and got back, to tell whether a cut makes them smaller: a
 * carried reply can lose its middle and still be one part.
 */
export function sentReplyCharacters(
  messages: readonly SessionMessage.WithParts[],
): number {
  return messages
    .filter(({ role }) => role === "assistant")
    .flatMap(({ parts }) => parts.filter(isSentReplyPart))
    .reduce((total, part) => {
      const said = isToolPart(part)
        ? JSON.stringify([part.input, part.output, part.errorText])
        : "text" in part
          ? part.text
          : "";
      return total + said.length;
    }, 0);
}

/**
 * The id of the step a boundary carries across (`carriedStep`), when it
 * carries one.
 */
export function carriedStepId(
  messages: readonly SessionMessage.WithParts[],
  rolledOverAfterMessageId: StoreId.Message | undefined,
): StoreId.Message | undefined {
  const boundary = messages.findIndex(
    (message) => message.id === rolledOverAfterMessageId,
  );
  const stepIndex =
    boundary === -1 ? undefined : carriedStepIndex(messages, boundary);
  const step = stepIndex === undefined ? undefined : messages[stepIndex];
  return carriedStep(step) === undefined ? undefined : step?.id;
}

/**
 * Where the step a boundary may carry is: the boundary itself, or, for a
 * boundary at the person's messages, the newest step before them. A message
 * the person sends while a turn runs is saved between its steps, so it is
 * the newest when the next step's request rolls over, and the step before it
 * ended on results the model has not read yet; a task's first request has
 * the chat's step that started it before its assignment the same way. A reply
 * that failed before a call of its own finished, as one refused for size
 * does, left those results unread too, so it is passed over.
 */
function carriedStepIndex(
  messages: readonly SessionMessage.WithParts[],
  boundary: number,
): number | undefined {
  for (let index = boundary; index >= 0; index--) {
    const message = messages[index];
    if (message?.role === "assistant" && !failedBeforeAResult(message)) {
      return index;
    }
    if (message?.role !== "assistant" && message?.role !== "user") {
      return undefined;
    }
  }
  return undefined;
}

/** Whether a reply sends nothing, or was cut off by a failure (`endedWell`) with no call finished. */
function failedBeforeAResult(
  message: SessionMessage.AssistantWithParts,
): boolean {
  return (
    !sendsSomething(message) ||
    (!endedWell(message) && carriedStep(message) === undefined)
  );
}

/**
 * The boundary's step as the window after it is sent it, when the cut came
 * between that step's results and the request that would have read them:
 * the calls the step made, each with its result, and what the model said
 * and reasoned on the way. Undefined for any other boundary.
 *
 * A rollover is drawn at the newest message, and a summarized one while the
 * request that reads the newest results is being built, so without this the
 * model never sees what its last call returned. Measured on Haiku 5.5
 * filling a sheet, every summarized rollover cut right after a result, and
 * the window after it spent two to eight steps reading the page again before
 * its next edit. Only the last step goes: the calls before it are what the
 * summary is for. A call with no result yet is left out, since its result is
 * what a provider needs beside it, and so are the data parts, which describe
 * the window the step was sent in, all but the rollover's own mark. So
 * is the step's usage: it measured the request at the cut, and read as the
 * new window's occupancy it would roll the session over again at once.
 */
export function carriedStep(
  message: SessionMessage.WithParts | undefined,
): SessionMessage.WithParts | undefined {
  if (message?.role !== "assistant") {
    return undefined;
  }
  const start = message.parts.findLastIndex(
    (part) => part.type === "step-start",
  );
  const parts = message.parts.slice(start + 1).filter(
    (part) =>
      // The rollover's own mark stays: no note renders it, and it is how
      // a refusal after the cut tells the window was already reset.
      (part.type === "data-contextRollover" ||
        !part.type.startsWith("data-")) &&
      (!isToolPart(part) ||
        part.state === "output-available" ||
        part.state === "output-error"),
  );
  if (!parts.some(isToolPart)) {
    return undefined;
  }
  const { usage: _usage, ...metadata } = message.metadata;
  return { ...message, metadata, parts };
}

/**
 * What a model turn said to the user, as a rollover carries it: the words it
 * sent with `send_to_user`, and those it ended on, after its last call. Lines
 * written between steps are part of the work and go with it. Undefined when it
 * said nothing of the kind.
 *
 * Its words alone, without what the provider signed or numbered them with,
 * which stands for a reply no longer whole. Without `sentBy` too: a request
 * leaves out words so marked because the call that sent them has them, and
 * that call is gone. And without the usage and error the turn ended on, which
 * describe a request nothing is sending any more.
 */
function carriedReply(
  message: SessionMessage.AssistantWithParts,
): SessionMessage.AssistantWithParts | undefined {
  const lastCall = message.parts.findLastIndex(isToolPart);
  const { error: _error, usage: _usage, ...metadata } = message.metadata;
  const isWhole = endedWell(message);
  const parts = message.parts.flatMap((part, index) => {
    if (
      part.type !== "text" ||
      part.text.trim() === "" ||
      (part.metadata.sentBy === undefined && !(isWhole && index > lastCall))
    ) {
      return [];
    }
    const { sentBy: _sentBy, ...partMetadata } = part.metadata;
    const { providerMetadata: _providerMetadata, ...words } = part;
    return [{ ...words, metadata: partMetadata }];
  });
  return parts.length === 0 ? undefined : { ...message, metadata, parts };
}

/**
 * A reply cut off by a failure was tried again and said whole after it. One
 * the user stopped stands, as `dropRetriedFailedMessages` reads it.
 */
function endedWell({ metadata }: SessionMessage.AssistantWithParts): boolean {
  const { error } = metadata;
  return (
    error === undefined ||
    (error.kind === "aborted" && error.reason !== "timeout")
  );
}

/** What the mark on a boundary's message says of the window it leaves. */
function markOn(
  boundary: SessionMessage.WithParts | undefined,
): SessionMessageDataPart.ContextRolloverDataPart | undefined {
  return boundary?.parts.findLast(
    (part) => part.type === "data-contextRollover",
  )?.data;
}

/**
 * The message a run of the chat's schedule began with as a rollover carries
 * it above the replies it carries of that run: when it started alone, without
 * what it was told to do. Undefined for any other message, a nudge included.
 */
function datedRun(
  message: SessionMessage.WithParts,
): SessionMessage.UserWithParts | undefined {
  const run = message.parts.find((part) => part.type === "data-scheduledRun");
  return message.role !== "user" || !run || run.data.nudge !== undefined
    ? undefined
    : {
        ...message,
        parts: [
          ...typedOnly(message).parts,
          { ...run, data: { ...run.data, dateOnly: true } },
        ],
      };
}

/**
 * The message the run of the chat's schedule the cut falls in began with,
 * with what the run was told to do, which a nudge or a task's report after it
 * doesn't say. Undefined where the user wrote after the run's last note, or
 * where the chat gave a task forked from it work of its own.
 */
function runUnderWay(
  beforeCut: readonly SessionMessage.WithParts[],
): SessionMessage.WithParts | undefined {
  const last = beforeCut.findLastIndex((message) =>
    message.parts.some((part) => part.type === "data-scheduledRun"),
  );
  const isOver = beforeCut
    .slice(last + 1)
    .some(
      (message) =>
        message.role === "user" &&
        (isTypedByUser(message) ||
          message.parts.some(
            (part) =>
              SessionMessageDataPart.kindOf(part.type)?.author === "chat",
          )),
    );
  const start = beforeCut
    .slice(0, last + 1)
    .findLast((message) => datedRun(message) !== undefined);
  return isOver || start === undefined
    ? undefined
    : {
        ...start,
        parts: start.parts.filter(
          (part) => part.type === "data-scheduledRun" || isCarried(part),
        ),
      };
}

/**
 * The newest steps of the last run before the one the boundary is at, as many
 * as fit `budget` characters, after the line that dates it: what it read and
 * how it did the job. A run that
 * watches for changes has what it saw last to compare with, and a reply with
 * no work in sight is one the model doubts it did.
 */
function lastRunSteps(
  beforeCut: readonly SessionMessage.WithParts[],
  budget: number,
): SessionMessage.WithParts[] {
  const earlier = beforeCut.slice(0, -1);
  const start = earlier.findLastIndex(
    (message) => datedRun(message) !== undefined,
  );
  const run = earlier[start] && datedRun(earlier[start]);
  if (run === undefined) {
    return [];
  }
  const after = earlier.slice(start + 1);
  const end = after.findIndex(
    (message) => message.role === "user" && isTypedByUser(message),
  );
  const steps: SessionMessage.WithParts[] = [];
  let left = budget;
  for (const message of after
    .slice(0, end === -1 ? undefined : end)
    .toReversed()) {
    const step = carriedStep(message);
    if (step === undefined) {
      continue;
    }
    left -= JSON.stringify(step.parts).length;
    if (left < 0) {
      break;
    }
    steps.unshift(step);
  }
  return steps.length === 0 ? [] : [run, ...steps];
}

/** The run each reply came in, by the reply's id: the newest begun before it, unless the user wrote since. */
function runsByReply(
  messages: readonly SessionMessage.WithParts[],
): Map<StoreId.Message, SessionMessage.UserWithParts> {
  const runs = new Map<StoreId.Message, SessionMessage.UserWithParts>();
  let run: SessionMessage.UserWithParts | undefined;
  for (const message of messages) {
    if (message.role === "assistant") {
      if (run !== undefined) {
        runs.set(message.id, run);
      }
    } else {
      run = datedRun(message) ?? (isTypedByUser(message) ? undefined : run);
    }
  }
  return runs;
}

/**
 * Whether the session's rollover boundary holds for a model, decided once.
 *
 * A rollover is a decision taken under a constraint, and the constraint can go
 * away. Reset on a small model, move to a roomy one, and an absolute boundary
 * would keep the task assembling from a narrowed history for the rest of its
 * life, hiding turns the new window has ample room for. So the first time a
 * model is asked after a boundary is drawn, its window is held against the
 * one the boundary was drawn under, and the verdict is recorded with the
 * boundary (`rolloverWindows`). Every later request for that model reads the
 * verdict rather than the window, which this process may know differently
 * after a restart or on another computer: the window a provider reports is
 * held in memory, and the catalog's can differ from it.
 *
 * The test is the window rather than the occupancy it was drawn against.
 * Occupancy would have to be compared across tokenizers to be of any use here,
 * and would have to estimate the size of a history nothing has measured since
 * it was hidden. A boundary cannot lift under the window it was drawn under,
 * since a rollover only ever happens once occupancy has passed it, and one
 * recorded before the window was stored alongside it cannot be judged, so it
 * holds. A model whose window is unknown offers nothing to compare, and gets
 * no verdict until it has one; the boundary holds meanwhile.
 *
 * Nothing here can send more than a window allows: a lifted history that
 * outgrows the model is measured, or refused for size, and rolled over again
 * like any other, which draws a new boundary and drops these verdicts.
 */
export function rolloverWindowDecision({
  rolledOverUnderUsableTokens,
  usable,
}: {
  rolledOverUnderUsableTokens: number | undefined;
  /** What the model being asked may use, from `usableContextTokens`. */
  usable: number | undefined;
}): Session.RolloverWindows[string] | undefined {
  if (usable === undefined) {
    return undefined;
  }
  return {
    lifted:
      rolledOverUnderUsableTokens !== undefined &&
      usable > rolledOverUnderUsableTokens,
    usableTokens: usable,
  };
}

/**
 * The boundary in force for `model`, from what the session recorded alone:
 * the boundary, unless the verdict recorded for that model lifted it. A
 * model with no verdict yet is held to it.
 */
export function contextRolloverBoundaryInForce({
  model,
  rolledOverAfterMessageId,
  rolloverWindows,
}: {
  /** The canonical id of the model being asked, if one is. */
  model: string | undefined;
  rolledOverAfterMessageId: StoreId.Message | undefined;
  rolloverWindows: Session.RolloverWindows | undefined;
}): StoreId.Message | undefined {
  return model !== undefined && rolloverWindows?.[model]?.lifted
    ? undefined
    : rolledOverAfterMessageId;
}

/**
 * Whether resetting the window now would actually free anything.
 *
 * Answered against the messages since the boundary in force
 * (`messagesSinceRollover`), so it reads as "how much has built up since the
 * last reset": what that reset carried is what the next would carry again.
 */
export function contextRolloverWouldReclaim(
  messagesSince: readonly SessionMessage.WithParts[],
): boolean {
  let assistantTurns = 0;
  for (const message of messagesSince) {
    if (message.role === "assistant" && sendsSomething(message)) {
      assistantTurns += 1;
      if (assistantTurns >= MIN_ASSISTANT_TURNS_TO_RECLAIM) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether a request the provider refused for size may be answered by a cut
 * before `MIN_ASSISTANT_TURNS_TO_RECLAIM` turns have built up: a few long
 * steps outgrow a smaller model, and with none every later message would be
 * refused the same way. Once for each message the person writes, so a turn
 * whose fixed parts nearly fill the window still can't cut on every step.
 */
export function refusalMayCutEarly(
  messagesSince: readonly SessionMessage.WithParts[],
): boolean {
  return (
    messagesSince.some(
      (message) => message.role === "assistant" && sendsSomething(message),
    ) &&
    messagesSince.some(
      (message) => message.role === "user" && isTypedByUser(message),
    )
  );
}

/**
 * Whether a request sends any of the message: a person's always does, and a
 * model turn does when it said or called something. A reply that failed
 * before it did (refused for size, an API error) sends nothing, so cutting
 * it reclaims nothing.
 */
function sendsSomething(message: SessionMessage.WithParts): boolean {
  return message.role !== "assistant" || message.parts.some(isSentReplyPart);
}

function isSentReplyPart({ type }: SessionMessagePart.Type): boolean {
  return type !== "step-start" && !type.startsWith("data-");
}

/**
 * A message's parts with its text cut down to a character budget, `whose`
 * naming its writer in the line that stands where the cut is.
 *
 * Both ends of the text survive and the middle goes. Which end of a long user
 * message carries the ask is not knowable here: "here is the log, find the
 * error" and "find the error in the log below" put it at opposite ends of the
 * same message. Keeping one end would decide that for the user and lose the
 * instruction outright half the time, while the payload those instructions
 * wrap around is the part that is bulky and the part the model can ask about.
 *
 * The budget spans the message rather than each part, so text parts before the
 * cut survive whole, text parts after it survive whole, and only the ones the
 * omission runs through are rewritten. Parts that hold no text are untouched.
 */
function cutTextToBudget(
  message: SessionMessage.WithParts,
  budget: number,
  whose: "the user's" | "your",
): SessionMessagePart.Type[] {
  const total = textLength(message);
  const headBudget = Math.ceil(budget / 2);
  const tailStart = total - (budget - headBudget);

  let consumed = 0;

  return message.parts.map((part) => {
    if (part.type !== "text") {
      return part;
    }

    const start = consumed;
    consumed += part.text.length;

    const head = truncateWithoutSplitting(
      part.text,
      Math.max(0, headBudget - start),
    );
    // A tail can open on the low half of a character whose high half was cut
    // away, which is the same broken encoding a naive head cut makes and which
    // providers reject. Dropping halves is what the sanitizer is for.
    // Capped at the part's own length: for a part that starts past tailStart
    // the overlap with the tail region is the whole part, and an uncapped
    // count would push the slice index negative and cut text the budget had
    // room for.
    const tail = sanitizeSurrogates(
      part.text.slice(
        part.text.length -
          Math.min(part.text.length, Math.max(0, consumed - tailStart)),
      ),
    );
    const omitted = part.text.length - head.length - tail.length;

    return omitted <= 0
      ? part
      : { ...part, text: `${head}${omissionMarker(omitted, whose)}${tail}` };
  });
}

/**
 * The line standing where a cut message's middle used to be.
 *
 * It disclaims itself, because both directions of confusion cost something. A
 * note read as the user speaking becomes an instruction the model follows, and
 * the user's own words read as a note become something it may ignore. Saying
 * whose text this is not settles both, and the count tells the model how much
 * of the message it is answering without.
 */
function omissionMarker(
  characters: number,
  whose: "the user's" | "your",
): string {
  return `\n\n[context rollover omitted ${characters} characters here; this bracketed line is not ${whose} text]\n\n`;
}

/**
 * User messages from the reset portion, oldest first, newest kept first.
 *
 * Walking backward means the budget is spent on what the user said most
 * recently, and an old message dropped for room is dropped whole rather than
 * cut in half.
 *
 * The newest one is retained whatever its size, because it is the turn the
 * model is being asked to answer. Dropping it produces a request in which the
 * user said nothing, which the model answers out of the older context instead:
 * it responds to the previous ask rather than the one just made, and nothing in
 * the transcript says why. A cut copy of the request beats no request at all,
 * so an oversized newest message is trimmed to the budget rather than left out.
 * A card's answer or a finished task is a message too and asks for nothing, so
 * the newest that does ask (`asksForWork`) is trimmed and kept behind it.
 */
function retainNewestUserMessages(
  messages: readonly SessionMessage.WithParts[],
  keepsStanding: boolean,
): SessionMessage.WithParts[] {
  const retained: SessionMessage.WithParts[] = [];
  const request = messages.findLast(
    (message) =>
      message.role === "user" && (!keepsStanding || asksForWork(message)),
  );
  let budget = RETAINED_USER_TEXT_CHARACTERS;

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "user") {
      continue;
    }

    const size =
      textLength(message) +
      (keepsStanding && retained.length > 0 ? notesLength(message) : 0);
    if (size > budget) {
      // The request being worked on is kept whole or cut but never dropped.
      // An older one that no longer fits ends the walk.
      if (message !== request) {
        break;
      }

      retained.unshift({
        ...message,
        parts: cutTextToBudget(
          retained.length === 0 ? message : typedOnly(message),
          budget,
          "the user's",
        ),
      });
      budget = 0;
      continue;
    }

    budget -= size;
    retained.unshift(retained.length === 0 ? message : typedOnly(message));
  }

  return retained;
}

/**
 * The model's replies from the reset portion (`carriedReply`), oldest first,
 * newest kept first, as the user's messages are: one that no longer fits ends
 * the walk, unless it is the newest, which is cut to the budget. With them,
 * where the window dates its runs, the start of each run they came in
 * (`datedRun`), counted against the same budget.
 */
function retainNewestReplies({
  budget,
  datesRuns,
  messages,
}: {
  budget: number;
  datesRuns: boolean;
  messages: readonly SessionMessage.WithParts[];
}): { replies: SessionMessage.WithParts[]; runs: SessionMessage.WithParts[] } {
  const retained: SessionMessage.WithParts[] = [];
  const runOf = datesRuns ? runsByReply(messages) : undefined;
  const runs = new Set<SessionMessage.WithParts>();
  let left = budget;
  for (const message of messages.toReversed()) {
    const reply =
      message.role === "assistant" ? carriedReply(message) : undefined;
    if (reply === undefined) {
      continue;
    }
    const run = runOf?.get(message.id);
    const size =
      textLength(reply) +
      (run === undefined || runs.has(run) ? 0 : RUN_DATE_CHARACTERS);
    if (size > left) {
      if (retained.length === 0 && left > 0) {
        retained.unshift({
          ...reply,
          parts: cutTextToBudget(reply, left, "your"),
        });
        if (run !== undefined) {
          runs.add(run);
        }
      }
      break;
    }
    left -= size;
    retained.unshift(reply);
    if (run !== undefined) {
      runs.add(run);
    }
  }
  return { replies: retained, runs: [...runs] };
}

/**
 * The data parts an older carried message keeps beside what its writer sent
 * with their own words (a person's files, marks and named skills, the chat's
 * words to a task): the answers to what was asked, which are the person's to
 * give though the app writes them down, the running processes the next note
 * is measured against (`backgroundProcesses` reads its last-told across the
 * whole history), the word that the app and not the person wrote a message,
 * and the rollover mark, which no note renders.
 */
const CARRIED_DATA_PARTS = new Set<SessionMessagePart.Type["type"]>([
  "data-backgroundProcesses",
  "data-contextRollover",
  "data-openedByApp",
  "data-questionAnswer",
]);

function isCarried({ type }: SessionMessagePart.Type): boolean {
  const author = SessionMessageDataPart.kindOf(type)?.author;
  return (
    !type.startsWith("data-") ||
    author === "person" ||
    author === "chat" ||
    CARRIED_DATA_PARTS.has(type)
  );
}

/**
 * A carried user message other than the newest, with only what the user
 * typed and sent. The notes the app attached to it (memory, the view, the
 * browser's tabs, the project, folder and setup changes) described the
 * moment it was sent. Carried on every older message, they cost a fresh window
 * more than the words they came with, so the newest of each that still stands
 * is put back once (`withStandingNotes`), and a `diff` note is measured from
 * the boundary or from the baseline a rollover rewrites.
 */
function typedOnly(
  message: SessionMessage.WithParts,
): SessionMessage.WithParts {
  const parts = message.parts.filter(isCarried);
  return parts.length === message.parts.length
    ? message
    : { ...message, parts };
}

/** Whether a message has work for the agent in it: words, a task's assignment or a run of the chat's schedule. */
function asksForWork(message: SessionMessage.WithParts): boolean {
  return (
    textLength(message) > 0 ||
    message.parts.some(
      ({ type }) =>
        type === "data-scheduledRun" ||
        SessionMessageDataPart.kindOf(type)?.author === "chat",
    )
  );
}

/**
 * The parts a carried message keeps whatever its age where the window keeps
 * what stands, beside `CARRIED_DATA_PARTS`: the word that another chat's agent
 * and not the person wrote the message, and what changed, measured against
 * every such note before it, so nothing after the cut says it again.
 */
const CARRIED_WITH_STANDING = new Set<SessionMessagePart.Type["type"]>([
  "data-checklistTicks",
  "data-diskSpace",
  "data-startedFromChat",
]);

/** Whether a part holds the whole of something that stands until the next part of its type. */
function isStanding({ type }: SessionMessagePart.Type): boolean {
  return (
    SessionMessageDataPart.kindOf(type)?.cadence === "state" ||
    // Told by its changes, with the whole layout stored beside them.
    type === "data-groupLayout"
  );
}

/**
 * The messages `kept` across a cut with the notes that still stand at it: the
 * newest of each standing kind, on the message it was said on, which is often
 * not the newest message, since a card's answer, a finished task and a task's
 * assignment each carry only some of them. One whose message is not carried
 * goes on without its words, except for what was on screen, which only those
 * words refer to. An older message keeps what the person picked to go with it.
 */
function withStandingNotes(
  beforeCut: readonly SessionMessage.WithParts[],
  kept: ReadonlyMap<StoreId.Message, SessionMessage.WithParts>,
): SessionMessage.WithParts[] {
  const saidOn = new Map(
    beforeCut.flatMap((message) =>
      message.parts
        .filter(isStanding)
        .map((part) => [part.type, message.id] as const),
    ),
  );
  return beforeCut.flatMap((message) => {
    const carried = kept.get(message.id);
    const notes = message.parts.flatMap((part): SessionMessagePart.Type[] => {
      if (isStanding(part) && saidOn.get(part.type) === message.id) {
        return carried || part.type !== "data-viewContext" ? [part] : [];
      }
      if (carried === undefined) {
        return [];
      }
      return keptWithMessage(part);
    });
    if (notes.length === 0) {
      return carried ?? [];
    }
    const said = new Set(notes.map(({ type }) => type));
    const others = (carried?.parts ?? []).filter(
      ({ type }) =>
        !said.has(type) &&
        // What changed in the tabs, which the whole layout is said in place of.
        type !== "data-layoutChanges",
    );
    return { ...(carried ?? message), parts: [...others, ...notes] };
  });
}

/** What an older carried message keeps of a part beside `typedOnly`: what the person picked, and `CARRIED_WITH_STANDING`. */
function keptWithMessage(
  part: SessionMessagePart.Type,
): SessionMessagePart.Type[] {
  if (part.type === "data-viewContext") {
    return [{ ...part, data: pickedForMessage(part.data) }];
  }
  return CARRIED_WITH_STANDING.has(part.type) ? [part] : [];
}

/**
 * Characters of the notes an older message is carried with, by the data they
 * are written from. Counted against the budget its words are, so a chat of
 * many card answers or picked files carries no more across a cut than a short
 * one does. The rollover's own mark is left out, since no note renders it.
 */
function notesLength(message: SessionMessage.WithParts): number {
  return [
    ...typedOnly(message).parts,
    ...message.parts.flatMap(keptWithMessage),
  ].reduce(
    (total, part) =>
      total +
      ("data" in part && part.type !== "data-contextRollover"
        ? JSON.stringify(part.data).length
        : 0),
    0,
  );
}

/**
 * What the person picked to go with a message, without the rest of what was on
 * screen: "compare these two" needs the two. A chip on the message puts the
 * page or folder it names on screen, so the screen stays with it.
 */
function pickedForMessage(
  view: SessionMessageDataPart.ViewContextDataPart,
): SessionMessageDataPart.ViewContextDataPart {
  const { attached, chosen, links, question } = view;
  if (attached !== undefined && attached.length > 0) {
    const {
      editedMessages: _editedMessages,
      groupFiles: _groupFiles,
      tabs: _tabs,
      ...rest
    } = view;
    return rest;
  }
  return {
    ...(chosen && { chosen }),
    ...(links && { links }),
    ...(question && { question }),
    screen: "conversation",
  };
}

function textLength(message: SessionMessage.WithParts): number {
  let total = 0;
  for (const part of message.parts) {
    if (part.type === "text") {
      total += part.text.length;
    }
  }
  return total;
}
