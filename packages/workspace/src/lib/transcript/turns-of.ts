import { type ChatMessageSent } from "../../schemas/chat-message-sent";
import { isEqual, unique as uniqueBy } from "radashi";
import { getDomain } from "tldts";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { askedOnCard } from "../../tools/connect-app-output";
import { isSameRow } from "../apps/card-row";
import { chooseAnswer, chooseInReply } from "../choose-call";
import { MID_TURN_NOTE } from "../chat/mid-turn";
import {
  isAppClosedNote,
  isFoundAtLaunchNote,
  isQuietTaskNote,
  isTaskNoteShown,
  lastBeforeClosing,
} from "../chat/wake-event";
import { dataPartVisibility } from "../data-part-visibility";
import { isModelSwitch } from "../model-change";
import { isSummarizing } from "../summarizing";
import { isUnmadeImage, type UnmadeImagePart } from "../unmade-image";
import { isUnmadeVideo, type UnmadeVideoPart } from "../unmade-video";
import { type ErrorOutcome, errorOutcomeOf } from "./error-outcome";
import { type ReplyError, replyErrorsOf } from "./reply-errors";
import { addImageModels } from "./image-models";
import { lateRuns } from "./late-replies";
import { opensTurn } from "./opens-turn";
import {
  onlyPersonFiles,
  type PersonFileOf,
  personFileOf,
  type PersonFiles,
} from "./person-files";
import {
  isStepPart,
  type StepPart,
  type StepShows,
  type TranscriptMessage,
  type TranscriptPart,
  type WrittenOn,
} from "./transcript-message";

/** A step and the facts measured about it. */
export interface TurnStep extends StepPart {
  facts?: SessionMessageDataPart.StepFactsDataPart;
  /** The person's files it read or changed. */
  files?: string[];
}

/**
 * A run of tool calls with nothing but the agent's words between them, in the
 * order they ran. Words followed by more calls are said inside it, so a long
 * turn draws one line per run rather than one per call and line said.
 */
export interface ActivityRow {
  /** The apps its calls reached, in the order they first did. */
  apps: string[];
  endedAt?: Date;
  /** The turn ended in words straight after a blocked step: a dead end, which opens by itself. */
  endsBlocked?: true;
  /** The person's files its calls read or changed, in the order they first did. */
  files: string[];
  id: StoreId.Part;
  /** The images its calls made, by the model that made them. */
  imageModels: SessionMessageDataPart.ImageModelCount[];
  kind: "activity";
  /** The projects other than the chat's own its calls reached, by folder name. */
  projects: string[];
  /** A call of it read what an iPhone saves from Apple Health. */
  readsHealth?: true;
  sites: string[];
  startedAt: Date;
  steps: TurnStep[];
  /** The words said between its calls, each before the call at `before`, an index into `steps`. */
  said: { before: number; part: SessionMessagePart.TextPart }[];
  /** What the agent called its newest named call; absent on a run it did not name. */
  title?: string;
}

/** Everything a turn draws, in order. */
export type TurnRow =
  | ActivityRow
  | {
      id: StoreId.Part;
      /** It still waits on the person, so it stays out of the fold. */
      isOpen: boolean;
      kind: "ask";
      part: SessionMessagePart.ToolPart;
    }
  | {
      /** A message the agent sent to another of the person's chats. */
      id: string;
      kind: "chat-message";
      message: ChatMessageSent;
    }
  | {
      /** What it draws: see `ErrorOutcome`. */
      draws: Exclude<ErrorOutcome["draws"], "none">;
      id: string;
      isLastMessage: boolean;
      /** Last, or above a retry that has said nothing yet, so what it says stands. */
      isLatestAttempt: boolean;
      kind: "error";
      message: TranscriptMessage & { role: "assistant" };
    }
  | {
      /**
       * The conversation stopped here because the app closed on the chat's
       * tasks, and nothing above offers to go on.
       */
      continues?: true;
      id: StoreId.Part;
      kind: "note";
      part: SessionMessagePart.DataPart;
    }
  | {
      /**
       * Where its stretch of the task's log starts: the message a send put
       * there. Absent on the card of the call that started the task, whose
       * stretch is the task's first.
       */
      from?: StoreId.Message;
      /**
       * The call's own part for the first task it started or sent work to,
       * so the card that comes up as the call arrives is the same row once
       * the task exists. A call reaching several tasks keys the rest by
       * their message or session.
       */
      id: StoreId.Message | StoreId.Part | StoreId.Session;
      /** What the agent called the work its call was part of. */
      activity?: string;
      kind: "task";
      /** The new task's name from its call, which its card shows until it reads the task's own. */
      name?: string;
      /** Absent while the call is still arriving or running and no task exists yet. */
      sessionId?: StoreId.Session;
      startedAt: Date;
      /** The call it stands for. */
      step: StoreId.Part;
    }
  | { id: StoreId.Part; kind: "text"; part: SessionMessagePart.TextPart }
  | {
      /** The clips the chat was told of here, to draw where no space takes them (`turnVideosOf`). */
      id: string;
      kind: "videos";
      videos: SessionMessageDataPart.VideoOutcome[];
    }
  | {
      /**
       * The videos calls asked for, one beside another, each a space of the
       * clip's shape that the clip fills. They stand in for the calls' steps.
       */
      id: string;
      kind: "video-spaces";
      steps: TurnStep[];
    };

/** See `Turn.lateReplies`. */
export interface LateReply {
  /** The computer that wrote it, where the records say. */
  on?: WrittenOn;
  turn: Turn;
}

/** See `Turn.computerLine`. */
export interface ComputerLine {
  computer: string;
  kind: "ranOn" | "stoppedOn";
}

/** What opens a turn: what the person sent, or what the chat told a task. */
export interface TurnOpener {
  chips: SessionMessageDataPart.SentChip[];
  files: SessionMessageDataPart.FileAttachmentDataPart[];
  folders: SessionMessageDataPart.SentFolderDataPart[];
  /** What the chat wrote to a task, drawn as its words rather than a person's. */
  fromChat?: SessionMessageDataPart.FromChatDataPart;
  /** It joined a turn already running rather than starting one. */
  joinedMidTurn: boolean;
  message: TranscriptMessage;
  notes: SessionMessagePart.DataPart[];
  /**
   * The card its files were picked on, for a message sent by choosing them
   * there, which is drawn as a line saying what was added rather than as the
   * person's own message.
   */
  picked?: SessionMessageDataPart.PickedFiles;
  text?: SessionMessagePart.TextPart;
}

type RatingCardPart = Extract<
  SessionMessagePart.DataPart,
  { type: "data-ratingCard" }
>;

/** A card that goes under the reply: what the person asked the agent to send the Instrument team, or an app to suggest. */
type AskedOfferPart = Extract<
  SessionMessagePart.ToolPart,
  { state: "output-available"; type: "tool-offer_feedback" }
>;

type BranchedFromPart = Extract<
  SessionMessagePart.DataPart,
  { type: "data-branchedFrom" }
>;

/**
 * What the working line says of a turn in flight. `thought` is the thought
 * nothing has followed yet, which the line opens onto, since no row draws one.
 * `summarizing` is a summary of the conversation being written ahead of the
 * next request, which the line names in place of Thinking. `since` is when
 * what came before the line ended, so a line that goes from Thinking to its
 * first call keeps one clock.
 */
type TurnLive =
  | {
      activityId: StoreId.Part;
      kind: "activity";
      since: Date;
      summarizing?: true;
      thought?: StepPart;
    }
  | { kind: "thinking"; since: Date; summarizing?: true; thought?: StepPart }
  | { kind: "writing" };

/**
 * Everything since the message the person typed, or since a wake that came
 * once the agent had answered: a sign-in answered or a task finished carries
 * the work on in a turn of its own with no opener, below the answer it
 * follows. A wake while the agent is still at it stays in the turn. `rows` is
 * all of it; `foldedRowIds` says which of them the Worked row stands for once
 * the turn folds.
 */
export interface Turn {
  /** The computer that wrote its newest reply, where the records say. */
  answeredOn?: WrittenOn;
  /** Whole replies other computers gave to its message as well (`lateRuns`), drawn folded under it. */
  lateReplies?: LateReply[];
  /**
   * The messages sent with its opener as one turn, each after the one
   * before (`sentWith`): ones the person sent while the agent worked, which
   * went to it together when that turn ended.
   */
  alsoSent?: TurnOpener[];
  /** The apps its work reached. */
  apps: string[];
  /** The cards that send its answers to the Instrument team, one per offer the person asked for, in call order, drawn after the turn and its footer. */
  askedOffers?: AskedOfferPart[];
  /** On a branch's last copied turn, the chat it was copied from, drawn after the turn and its footer. */
  branchedFrom?: BranchedFromPart;
  /** When it stopped working and writing; absent while it works. */
  endedAt?: Date;
  /** The person's files its work read or changed. */
  files: string[];
  /** The rows the Worked row stands for. Empty when the turn does not fold. */
  foldedRowIds: ReadonlySet<string>;
  /** The folded row the Worked row draws at: where the work starts, under what was said before it. */
  foldLineAt?: string;
  id: StoreId.Message;
  /**
   * The computer line above its work, where a message was moved from one
   * computer to another and both began on it: which one the work was done
   * on, or, where the one before it stopped partway, which one stopped.
   */
  computerLine?: ComputerLine;
  /** What came of the last image it asked for, for the session's card (`imageCardOf`). */
  image?: "made" | UnmadeImagePart;
  /** The last video the turn asked for that nothing connected could make. */
  unmadeVideo?: UnmadeVideoPart;
  /** The images its work made, by the model that made them. */
  imageModels: SessionMessageDataPart.ImageModelCount[];
  /** Taken over from the chat a task forked from, ahead of the task's own work. */
  inherited: boolean;
  live?: TurnLive;
  opener?: TurnOpener;
  phase: "done" | "interrupted" | "working";
  /** The projects other than the chat's own its work reached, by folder name. */
  projects: string[];
  /**
   * Its message waits for the agent to read it: sent while the turn before
   * it works, and read at that turn's next step. Such a turn has nothing
   * but its message.
   */
  queued: boolean;
  /** The card asking how it went, drawn after the turn and its footer. */
  ratingCard?: RatingCardPart;
  /** Its work read what an iPhone saves from Apple Health. */
  readsHealth?: true;
  /** Its assistant messages, for what its footer says of them. */
  replies: (SessionMessage.Assistant & { parts: TranscriptPart[] })[];
  rows: TurnRow[];
  sites: string[];
  sources: (
    | SessionMessagePart.SourceDocumentPart
    | SessionMessagePart.SourceUrlPart
  )[];
  startedAt: Date;
  /** The line a side call wrote for the Worked row, once it has. */
  summary?: string;
  /**
   * Its rows until its fold closes, and which of them the fold takes, where
   * folding moves words into the runs they were said in (`foldedTurnRows`):
   * the words still between the steps, as they stood while it worked.
   */
  unfolded?: Pick<Turn, "foldedRowIds" | "rows">;
  /** What came of videos the chat asked for, as the turn's notes tell it. */
  videoOutcomes?: SessionMessageDataPart.VideoOutcome[];
  /** Every call the Worked row stands for failed, so it wears the warning mark. */
  workFailed?: true;
  /** How long its work took, up to the words it ended on; a turn of only words and thinking, up to its end. */
  workedMs: number;
}

/** How long a finished turn waits for its summary before it folds without one. */
export const FOLD_WAIT_MS = 4000;

export interface TurnsOfOptions {
  isRunning: boolean;
  /** Which files are the person's; without it no row shows one. */
  personFiles?: PersonFiles;
  /** The session being read; a task's history begins with its chat's messages. */
  sessionId?: StoreId.Session;
  /**
   * The calls whose videos this computer has as being made, for one that was
   * cut off before it could say it had asked.
   */
  videosInTheMaking?: readonly StoreId.Part[];
}

/** Each turn from an earlier call, kept while its messages stay the same objects. */
export type TurnsCache = Map<
  StoreId.Message,
  {
    cutAcross: boolean;
    /** It has the note that offers to go on, which that note's row reads. */
    continues: boolean;
    /** Its cut-off video calls, and whether each is known to have asked (`AskedVideo.cutOff`). */
    cutOffVideos: { hasAsked: boolean; id: StoreId.Part }[];
    /** It has the last message of the conversation, which its errors' rows read. */
    endsSession: boolean;
    /** No message the person typed comes after it, which its open questions read. */
    holdsLast: boolean;
    isLive: boolean;
    /** The messages of each reply that came late to it. */
    late: TranscriptMessage[][];
    /** What said which of its files are the person's. */
    personFiles: PersonFiles | undefined;
    queued: boolean;
    slice: TranscriptMessage[];
    turn: Turn;
  }
>;

/**
 * The turns a session's messages come to. The one place that decides what
 * belongs together and what folds: the same messages always give the same
 * turns, so a change to the rules rewrites no records, and everything drawn
 * reads the answer rather than working it out from a part.
 *
 * With a `cache`, a slice whose messages are the same objects as last time
 * keeps its turn, so a token streaming into the last reply rebuilds one turn.
 */
export function turnsOf(
  all: readonly TranscriptMessage[],
  { isRunning, personFiles, sessionId, videosInTheMaking = [] }: TurnsOfOptions,
  cache?: TurnsCache,
): Turn[] {
  // A task's finish that waits for the rest of its box, or its turn's end on a
  // folder card, draws nothing, and must neither open a turn nor sit between a
  // reply and what follows it.
  const drawn = all.filter(
    (message) => !isQuietTaskNote(message) || isFoundAtLaunchNote(message),
  );
  const runs = lateRuns(drawn, ({ writtenOn }) => writtenOn?.device);
  const isLate = new Set(
    runs.flatMap((run) => run.messages.map(({ id }) => id)),
  );
  const messages =
    isLate.size === 0 ? drawn : drawn.filter(({ id }) => !isLate.has(id));
  const slices = turnSlices(messages);
  // Once a turn is running, whatever it is on is past what the app closed on.
  const lastMessage = isRunning ? messages.at(-1) : lastBeforeClosing(messages);
  const continuesAt = isRunning ? undefined : noteToContinueAt(messages);
  // A wake carrying a turn on is not the person writing past it.
  const lastTyped = slices.findLastIndex(
    ([first]) => first !== undefined && opensTurn(first),
  );
  const liveAt = isRunning ? liveTurnAt(slices) : -1;
  const askedVideos = new Set([
    ...videosInTheMaking,
    ...videoOutcomesIn(messages).map(({ id }) => id),
  ]);
  const fileOf = personFileOf(personFiles);
  const ownProjects = personFiles?.projects ?? [];
  return slices.flatMap((slice, index) => {
    const [first] = slice;
    if (!first) {
      return [];
    }
    const next = slices[index + 1]?.[0];
    const cutAcross = next !== undefined && joinedMidTurn(next);
    const isLive = index === liveAt;
    const queued = liveAt !== -1 && index > liveAt;
    const holdsLast = index >= lastTyped;
    const endsSession =
      lastMessage !== undefined && slice.includes(lastMessage);
    const continues = continuesAt !== undefined && slice.includes(continuesAt);
    const computerLine = computerLineOf(
      slices[index - 1],
      slice,
      slices[index + 1],
    );
    const late = runs
      .filter(({ under }) => slice.some(({ id }) => id === under))
      .map((run) => run.messages);
    const kept = cache?.get(first.id);
    if (
      kept &&
      kept.isLive === isLive &&
      kept.queued === queued &&
      kept.cutAcross === cutAcross &&
      kept.continues === continues &&
      isEqual(kept.turn.computerLine, computerLine) &&
      // Any message after it, a wake's included, tells an error it is not the
      // last message.
      (kept.endsSession === endsSession ||
        !slice.some((each) => hasError(each) || endedOnClosedCall(each))) &&
      // A message the person typed after it closes a question written past.
      (kept.holdsLast === holdsLast ||
        !kept.turn.rows.some((row) => row.kind === "ask" && row.isOpen)) &&
      kept.cutOffVideos.every(
        ({ hasAsked, id }) => askedVideos.has(id) === hasAsked,
      ) &&
      kept.slice.length === slice.length &&
      kept.slice.every((message, at) => message === slice[at]) &&
      isSameRuns(kept.late, late) &&
      (kept.personFiles === personFiles ||
        (isEqual(
          kept.turn.projects,
          otherProjects(
            slice.flatMap(({ parts }) => parts.filter(isStepPart)),
            ownProjects,
          ),
        ) &&
          isEqual(kept.turn.files, personFilesIn(slice, fileOf))))
    ) {
      kept.personFiles = personFiles;
      return [kept.turn];
    }
    const built = buildTurn(first, slice, {
      askedVideos,
      continuesAt,
      cutAcross,
      isLive,
      fileOf,
      lastMessage,
      ownProjects,
      queued,
      sessionId,
      writtenPast: !holdsLast,
    });
    const answeredOn = writerOf(slice);
    const turn: Turn = {
      ...built,
      ...(answeredOn && { answeredOn }),
      ...(computerLine && { computerLine }),
      ...(late.length > 0 && {
        lateReplies: late.flatMap((run): LateReply[] => {
          const [start] = run;
          const on = writerOf(run);
          return start
            ? [
                {
                  ...(on && { on }),
                  turn: buildTurn(start, run, {
                    askedVideos,
                    continuesAt: undefined,
                    cutAcross: false,
                    isLive: false,
                    fileOf,
                    lastMessage,
                    ownProjects,
                    queued: false,
                    sessionId,
                    writtenPast: true,
                  }),
                },
              ]
            : [];
        }),
      }),
    };
    cache?.set(first.id, {
      continues,
      cutAcross,
      cutOffVideos: slice
        .flatMap((message) => message.parts)
        .filter(isStepPart)
        .filter((step) => step.video?.cutOff)
        .map(({ metadata: { id } }) => ({ hasAsked: askedVideos.has(id), id })),
      endsSession,
      holdsLast,
      isLive,
      late,
      personFiles,
      queued,
      slice,
      turn,
    });
    return [turn];
  });
}

/**
 * The apps, sites and person's files `steps` reached, in the order they first
 * did, and whether they read Apple Health's, as one row of them all shows
 * them. `body` holds what was measured about each.
 */
export function placesReached(
  steps: readonly StepPart[],
  body: readonly TranscriptMessage[],
  personFiles: PersonFiles | undefined,
): Pick<ActivityRow, "apps" | "files" | "projects" | "readsHealth" | "sites"> {
  const facts = factsByStep(body);
  const fileOf = personFileOf(personFiles);
  const ownProjects = personFiles?.projects ?? [];
  const [first] = steps;
  if (!first) {
    return { apps: [], files: [], projects: [], sites: [] };
  }
  const row = newActivity(first);
  for (const step of steps) {
    addStep(row, step, facts.get(step.metadata.id), fileOf, ownProjects);
  }
  return {
    apps: row.apps,
    files: row.files,
    projects: row.projects,
    ...(row.readsHealth && { readsHealth: true as const }),
    sites: sitesWorkedOn([row]),
  };
}

/** The sites the work's browser was on, or those its searches read when it opened none. */
function sitesWorkedOn(rows: readonly ActivityRow[]): string[] {
  const opened = unique(
    rows.flatMap((row) => row.steps.flatMap((step) => step.facts?.hosts ?? [])),
  );
  return opened.length > 0
    ? opened
    : firstSearched(rows.flatMap((row) => row.sites));
}

/** How many of the sites a search came back from or a read reached a line shows. */
const SEARCHED_SHOWN = 3;

/**
 * The hosts of the first few sites among `hosts`, which searches and reads
 * fill by the dozen. A site is what the window's row of icons takes for one:
 * its registrable domain, where `someone.github.io` is a site of its own.
 */
export function firstSearched(hosts: readonly string[]): string[] {
  return uniqueBy(
    hosts,
    (host) => getDomain(host, { allowPrivateDomains: true }) ?? host,
  ).slice(0, SEARCHED_SHOWN);
}

/** The projects some calls reached other than the chat's own, in the order they first did. */
function otherProjects(
  steps: readonly StepPart[],
  ownProjects: readonly string[],
): string[] {
  return unique(steps.flatMap(({ projects }) => projects ?? [])).filter(
    (name) => !ownProjects.includes(name),
  );
}

/** The person's files the messages' calls named or changed. */
function personFilesIn(
  slice: readonly TranscriptMessage[],
  fileOf: PersonFileOf,
): string[] {
  const facts = factsByStep(slice);
  return onlyPersonFiles(
    slice
      .flatMap((message) => message.parts)
      .filter(isStepPart)
      .flatMap((step) => filesOf(step, facts.get(step.metadata.id))),
    fileOf,
  );
}

/**
 * The files a call reached: the one a file tool's call names, and those the
 * disk says a shell call made or changed. What the call's words alone say it
 * read is a guess (`via: "command"`), and one it deleted is not there to name.
 */
function filesOf(
  step: StepPart,
  facts: SessionMessageDataPart.StepFactsDataPart | undefined,
): string[] {
  return [
    ...(step.file === undefined ? [] : [step.file]),
    ...(facts?.files ?? [])
      .filter(
        ({ change, via }) =>
          via === "disk" && (change === "changed" || change === "created"),
      )
      .map(({ path }) => path),
  ];
}

/**
 * Whether a turn is folded at this moment: it folds (see `foldedRows`), and
 * either its summary has arrived or it has waited long enough for it.
 */
export function isTurnFolded(turn: Turn, now: number): boolean {
  if (turn.foldedRowIds.size === 0) {
    return false;
  }
  return (
    turn.summary !== undefined ||
    (turn.endedAt !== undefined && now - turn.endedAt.getTime() >= FOLD_WAIT_MS)
  );
}

/**
 * The turn with the rows it shows now. One that is to fold keeps its rows as
 * they stood while it worked until it does, so its end moves nothing and the
 * fold closes over every row it takes.
 */
export function turnAsShown(turn: Turn, isFolded: boolean): Turn {
  return isFolded || turn.unfolded === undefined
    ? turn
    : { ...turn, ...turn.unfolded };
}

/** What stands under the last turn of a reply: its footer's messages and its card. */
export interface ReplyEnd {
  /** Every reply the turns from the message to here gave. */
  replies: Turn["replies"];
  /** The cards that send answers to the Instrument team, every one those turns have, in call order. */
  askedOffers?: AskedOfferPart[];
  /** What went wrong behind it that no card says, when anything did. */
  errors?: ReplyError[];
  /** The card asking how it went, from whichever of those turns has one. */
  ratingCard?: RatingCardPart;
  /** The reply ends in words, so it has a footer. */
  hasFooter: boolean;
}

const replyEndCache = new WeakMap<Turn, { chain: Turn[]; end: ReplyEnd }>();

/**
 * The replies a session's turns make. A turn a wake opens carries on the turn
 * before it, so the turns from one message to the next read as one reply: one
 * footer, its asked offers and one rating card, under the last of them once it has stopped
 * working. A scheduled run's turn starts a reply of its own, as a message would,
 * and so does the turn of a computer the message was moved to.
 * `ends` is keyed by that last turn, and a turn absent from it draws neither;
 * `carriedOn` names each turn that continues the one above it. An end keeps
 * its object while its turns do, so the turn it ends redraws only when one of
 * them moves.
 */
export function repliesOf(turns: readonly Turn[]): {
  carriedOn: Set<StoreId.Message>;
  ends: Map<StoreId.Message, ReplyEnd>;
} {
  const ends = new Map<StoreId.Message, ReplyEnd>();
  const carriedOn = new Set<StoreId.Message>();
  let chain: Turn[] = [];
  turns.forEach((turn, index) => {
    chain.push(turn);
    const next = turns[index + 1];
    if (next && carriesOn(next, turn)) {
      carriedOn.add(next.id);
      return;
    }
    if (turn.phase !== "working") {
      ends.set(turn.id, replyEndOf(chain));
    }
    chain = [];
  });
  return { carriedOn, ends };
}

/** Whether a turn carries on the reply of the one before it, as one a wake opens does. */
export function carriesOn(turn: Turn, before: Turn): boolean {
  return (
    !turn.opener &&
    turn.inherited === before.inherited &&
    turn.computerLine === undefined &&
    !turn.rows.some(
      (row) =>
        row.kind === "note" &&
        row.part.type === "data-scheduledRun" &&
        row.part.data.nudge === undefined,
    )
  );
}

function replyEndOf(chain: Turn[]): ReplyEnd {
  const last = chain.at(-1);
  if (!last) {
    return { hasFooter: false, replies: [] };
  }
  const kept = replyEndCache.get(last);
  if (
    kept &&
    kept.chain.length === chain.length &&
    kept.chain.every((turn, at) => turn === chain[at])
  ) {
    return kept.end;
  }
  const replies = chain.flatMap((turn) => turn.replies);
  const askedOffers = chain.flatMap((turn) => turn.askedOffers ?? []);
  const ratingCard = chain.find((turn) => turn.ratingCard)?.ratingCard;
  const errors = replyErrorsOf(chain);
  const end: ReplyEnd = {
    hasFooter:
      replies.length > 0 &&
      last.rows.findLast((row) => !isAside(row))?.kind === "text",
    ...(askedOffers.length > 0 && { askedOffers }),
    ...(errors.length > 0 && { errors }),
    ...(ratingCard && { ratingCard }),
    replies,
  };
  replyEndCache.set(last, { chain, end });
  return end;
}

/** The card a session shows for an image its agent could not make. */
export interface ImageCard {
  /** A later turn made an image, so nothing is left to offer. */
  isMadeSince: boolean;
  part: UnmadeImagePart;
  /** The turn it is drawn under. */
  turnId: StoreId.Message;
}

/**
 * The session's one card for an image its agent could not make, under the
 * newest turn that ended without one, so asking again moves the offer down
 * rather than making a second. A plan's refusal that a later image got past
 * has none; one that wanted an account keeps its card, which says who signed
 * in above the image that came of it.
 */
export function imageCardOf(turns: readonly Turn[]): ImageCard | undefined {
  let isMadeSince = false;
  for (const turn of turns.toReversed()) {
    if (turn.inherited) {
      return undefined;
    }
    if (turn.image === "made") {
      isMadeSince = true;
    } else if (turn.image) {
      return isMadeSince && turn.image.output.errorType === "refused"
        ? undefined
        : { isMadeSince, part: turn.image, turnId: turn.id };
    }
  }
  return undefined;
}

/** The card a session shows for a video nothing connected could make. */
export interface VideoCard {
  part: UnmadeVideoPart;
  /** The turn it is drawn under. */
  turnId: StoreId.Message;
}

/**
 * The session's one card for a video nothing connected could make, under the
 * newest turn that ended without one, as an image's is. It stays above the
 * video that came of it, saying what was connected.
 */
export function videoCardOf(turns: readonly Turn[]): undefined | VideoCard {
  const turn = turns.findLast((each) => each.inherited || each.unmadeVideo);
  return turn?.unmadeVideo && !turn.inherited
    ? { part: turn.unmadeVideo, turnId: turn.id }
    : undefined;
}

/**
 * Which turn the running agent is on, the rest after it being messages that
 * wait for it. A message sent during a step opens a turn of its own before
 * the agent has read it, so the messages the person sent since the agent last
 * wrote are each a turn of nothing but that message. The agent is on the turn
 * before them while its reply is unfinished (`isReplyOpen`) or a step there is
 * still going (`isStillGoing`), and reads them all when that ends; otherwise
 * it is on the first of them, and the rest wait behind it. With none, it is on
 * the last turn.
 */
function liveTurnAt(slices: readonly (readonly TranscriptMessage[])[]): number {
  let unread = slices.length;
  while (unread > 0 && isUnreadMessage(slices[unread - 1])) {
    unread -= 1;
  }
  if (unread === slices.length) {
    return slices.length - 1;
  }
  const before = slices[unread - 1] ?? [];
  return isReplyOpen(before) || before.some(isStillGoing) ? unread - 1 : unread;
}

/**
 * Whether the newest reply's request is still out, which has no part to show
 * for it before its first words and between one part and the next.
 */
function isReplyOpen(slice: readonly TranscriptMessage[]): boolean {
  const reply = slice.findLast((message) => message.role === "assistant");
  return reply !== undefined && reply.metadata.finishedAt === undefined;
}

/** A turn of one message the person sent that the agent has not read, and any wakes since. */
function isUnreadMessage(slice: readonly TranscriptMessage[] | undefined) {
  const [message] = slice ?? [];
  return (
    message !== undefined &&
    slice?.every((each) => each.role === "user") === true &&
    opensTurn(message) &&
    !joinedMidTurn(message)
  );
}

/**
 * The messages cut into turns: each message a person typed opens one, and what
 * follows belongs to it until the next. A wake after the turn ended in words
 * (a task finished, a permission or sign-in answered) opens one of its own
 * with no opener, which carries the work on below what was already shown, so
 * a turn that ended and folded stays as it was. A message sent with the ones
 * before it (`sentWith`) stays in their turn, which answers them together.
 */
function turnSlices<T extends TranscriptMessage>(
  messages: readonly T[],
): T[][] {
  const slices: T[][] = [];
  for (const message of messages) {
    const current = slices.at(-1);
    if (current && joinsOpeners(message, current)) {
      current.push(message);
    } else if (
      !current ||
      opensTurn(message) ||
      isSecondRun(message, current) ||
      (isWake(message) &&
        (endedInWords(current) || startsScheduledRun(message)))
    ) {
      slices.push([message]);
    } else {
      current.push(message);
    }
  }
  return slices;
}

/**
 * The computer line of a slice that is one of two computers' work on one
 * message: the second's says the first stopped partway, or both say whose
 * they are where the first finished or was never heard to stop. A first with
 * nothing to show leaves the second's as any other turn.
 */
function computerLineOf(
  before: readonly TranscriptMessage[] | undefined,
  slice: readonly TranscriptMessage[],
  after: readonly TranscriptMessage[] | undefined,
): ComputerLine | undefined {
  const moved = slice[0] && movedFromIn(slice[0], before);
  const movedOn = after?.[0] && movedFromIn(after[0], slice);
  if (moved && hasStopped(moved, before)) {
    return { computer: moved.computer, kind: "stoppedOn" };
  }
  if (moved) {
    if (!hasReply(before)) {
      return undefined;
    }
    const on = slice[0]?.role === "user" ? slice[0].writtenOn : undefined;
    return on && { computer: on.name, kind: "ranOn" };
  }
  return movedOn && !hasStopped(movedOn, slice) && hasReply(slice)
    ? { computer: movedOn.computer, kind: "ranOn" }
    : undefined;
}

/** Whether the computer a message was moved from stopped partway, when it was moved or since. */
function hasStopped(
  moved: SessionMessageDataPart.MovedFromDataPart,
  run: readonly TranscriptMessage[] | undefined,
): boolean {
  const last = run?.findLast((message) => message.role === "assistant");
  return (
    moved.standing === "stopped" ||
    (last?.role === "assistant" && last.metadata.finishReason === "aborted")
  );
}

/** Whether a computer's work on a message has anything to show. */
function hasReply(run: readonly TranscriptMessage[] | undefined): boolean {
  return (
    run?.some(
      (message) => message.role === "assistant" && message.parts.length > 0,
    ) === true
  );
}

/** The computer that wrote the newest reply of a run, where the records say. */
function writerOf(
  run: readonly TranscriptMessage[] | undefined,
): undefined | WrittenOn {
  return run?.findLast((message) => message.role === "assistant")?.writtenOn;
}

function isSameRuns(
  a: readonly TranscriptMessage[][],
  b: readonly TranscriptMessage[][],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (run, index) =>
        run.length === b[index]?.length &&
        run.every((message, at) => message === b[index]?.[at]),
    )
  );
}

/**
 * Whether a message begins another computer's work on the message `run` is
 * on, where `run` has something to tell it from.
 */
function isSecondRun(
  message: TranscriptMessage,
  run: readonly TranscriptMessage[],
): boolean {
  const moved = movedFromIn(message, run);
  return moved !== undefined && (hasReply(run) || hasStopped(moved, run));
}

/**
 * The computer before a run, by what its notes say (`movedFromOn`), or by who
 * wrote `before` where the notes say nothing: a computer that had not heard
 * the first one had started tells of none.
 */
function movedFromIn(
  message: TranscriptMessage,
  before: readonly TranscriptMessage[] | undefined,
): SessionMessageDataPart.MovedFromDataPart | undefined {
  const told = movedFromOn(message);
  if (told) {
    return told;
  }
  const writer = writerOf(before);
  return message.role === "user" &&
    message.metadata.turnAsk !== undefined &&
    message.writtenOn &&
    writer &&
    writer.device !== message.writtenOn.device &&
    !opensTurn(message) &&
    hasReply(before)
    ? { computer: writer.name, standing: "working" }
    : undefined;
}

/** What the notes a moved message's turn begins with say of the computer before it. */
function movedFromOn(
  message: TranscriptMessage,
): SessionMessageDataPart.MovedFromDataPart | undefined {
  return message.parts.find((part) => part.type === "data-movedFrom")?.data;
}

/**
 * Whether a message was sent with the messages a turn opens on, which are
 * all it has so far: the first of them is the one it names.
 */
function joinsOpeners(
  message: TranscriptMessage,
  slice: readonly TranscriptMessage[],
): boolean {
  return (
    message.role === "user" &&
    message.metadata.sentWith !== undefined &&
    slice[0]?.id === message.metadata.sentWith &&
    slice.every((each) => each.role === "user" && opensTurn(each))
  );
}

/**
 * Whether a message is the app waking the agent: a user message other than a
 * branch's note on its copied history, counted from before its parts arrive,
 * since a message is written ahead of them.
 */
function isWake(message: TranscriptMessage): boolean {
  return (
    message.role === "user" &&
    (message.parts.length === 0 ||
      message.parts.some((part) => part.type !== "data-branchedFrom"))
  );
}

/**
 * Whether a wake starts a scheduled run, the schedule's or the person's Run
 * Now: a reply of its own, under its gray bubble. A nudge carries on the run
 * it nudges.
 */
export function startsScheduledRun(message: TranscriptMessage): boolean {
  return message.parts.some(
    (part) =>
      part.type === "data-scheduledRun" && part.data.nudge === undefined,
  );
}

/** Whether the newest of a turn's messages ended with words the agent finished saying. */
function endedInWords(slice: readonly TranscriptMessage[]): boolean {
  const last = slice.findLast((message) => message.role === "assistant");
  if (
    !last ||
    last !== slice.at(-1) ||
    isReplyOpen(slice) ||
    isStillGoing(last)
  ) {
    return false;
  }
  const said = last.parts.findLast(
    (part) => part.type === "text" || isStepPart(part),
  );
  return said?.type === "text" && !saysNothing(said.text);
}

/** Whether a reply failed, which is when its rows read the session's last message. */
function hasError(message: TranscriptMessage): boolean {
  return message.role === "assistant" && message.metadata.error !== undefined;
}

/** Whether a message has a step or words the agent is still on. */
function isStillGoing(message: TranscriptMessage): boolean {
  return message.parts.some((part) =>
    part.type === "text"
      ? part.state === "streaming"
      : isStepPart(part) && isRunningStep(part),
  );
}

function joinedMidTurn(message: TranscriptMessage): boolean {
  return message.parts.some(
    (part) =>
      part.type === "data-intent" && part.data.text.includes(MID_TURN_NOTE),
  );
}

interface BuildOptions {
  /** The calls known to have asked a provider for their video. */
  askedVideos: ReadonlySet<StoreId.Part>;
  /** The note that offers to go on (`noteToContinueAt`). */
  continuesAt: TranscriptMessage | undefined;
  cutAcross: boolean;
  queued: boolean;
  /** A message the person typed comes after this turn. */
  writtenPast: boolean;
  isLive: boolean;
  fileOf: PersonFileOf;
  /** The last message of the conversation (`lastBeforeClosing`). */
  lastMessage: TranscriptMessage | undefined;
  /** The projects the chat has been filed under, which the work's marks leave out. */
  ownProjects: readonly string[];
  sessionId: StoreId.Session | undefined;
}

function buildTurn(
  first: TranscriptMessage,
  slice: readonly TranscriptMessage[],
  options: BuildOptions,
): Turn {
  const { cutAcross, isLive, sessionId } = options;
  const opener = opensTurn(first) ? openerOf(first) : undefined;
  const sentWith = opener
    ? slice.slice(1).filter((message) => joinsOpeners(message, [first]))
    : [];
  const body = opener ? slice.slice(1 + sentWith.length) : slice;
  const plainRows = rowsOf(body, options, { tucksWords: false });
  const replies = body.filter(
    (message): message is Turn["replies"][number] =>
      message.role === "assistant",
  );
  const phase = isLive
    ? "working"
    : !cutAcross && wasInterrupted(replies, plainRows)
      ? "interrupted"
      : "done";
  const endedAt = isLive ? undefined : lastEventAt(body);
  const correctedFrom = body
    .find((_, index) => correctsReply(body, index))
    ?.parts.find((part) => isStepPart(part) && !isThought(part))?.metadata.id;
  const { rows, folded, unfolded } = foldedTurnRows(plainRows, body, options, {
    correctedFrom,
    phase,
  });
  const activities = rows.filter(
    (row): row is ActivityRow => row.kind === "activity",
  );
  const sources = body.flatMap((message) =>
    message.parts.filter(
      (part): part is Turn["sources"][number] =>
        part.type === "source-document" || part.type === "source-url",
    ),
  );
  const summary = body
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "data-workSummary")?.data.words;
  const live = isLive ? liveOf(rows, body, first) : undefined;
  const startedAt = first.metadata.createdAt;
  const askedOffers = body
    .flatMap((message) => message.parts)
    .filter(isAskedOffer);
  const ratingCard = body
    .flatMap((message) => message.parts)
    .find(isShownRatingCard);
  const image = lastImageOf(body);
  const unmadeVideo = body
    .flatMap((message) => message.parts)
    .findLast(
      (part): part is UnmadeVideoPart =>
        !isStepPart(part) && isUnmadeVideo(part),
    );
  const videoOutcomes = videoOutcomesIn(body);
  const branchedFrom = body
    .flatMap((message) => message.parts)
    .find(
      (part): part is BranchedFromPart => part.type === "data-branchedFrom",
    );
  return {
    ...(sentWith.length > 0 && { alsoSent: sentWith.map(openerOf) }),
    apps: unique(activities.flatMap((row) => row.apps)),
    ...(askedOffers.length > 0 && { askedOffers }),
    ...(branchedFrom && { branchedFrom }),
    ...(endedAt && { endedAt }),
    files: onlyPersonFiles(
      activities.flatMap((row) => row.files),
      options.fileOf,
    ),
    foldedRowIds: folded.ids,
    ...(folded.lineAt !== undefined && { foldLineAt: folded.lineAt }),
    id: first.id,
    ...(image && { image }),
    imageModels: activities.reduce<SessionMessageDataPart.ImageModelCount[]>(
      (counts, row) => addImageModels(counts, row.imageModels),
      [],
    ),
    inherited:
      sessionId !== undefined && first.metadata.sessionId !== sessionId,
    ...(live && { live }),
    ...(opener && { opener }),
    phase,
    projects: unique(activities.flatMap((row) => row.projects)),
    queued: options.queued,
    ...(ratingCard && { ratingCard }),
    ...(activities.some((row) => row.readsHealth) && {
      readsHealth: true as const,
    }),
    replies,
    rows,
    sites: sitesWorkedOn(activities),
    sources,
    startedAt,
    ...(summary !== undefined && { summary }),
    ...(isFailedWork(rows, folded.ids) && { workFailed: true as const }),
    ...(unfolded && { unfolded }),
    ...(unmadeVideo && { unmadeVideo }),
    ...(videoOutcomes.length > 0 && { videoOutcomes }),
    workedMs: workedMs(rows, startedAt, endedAt),
  };
}

/** Whether the folded work made at least one call and every call failed. */
function isFailedWork(
  rows: readonly TurnRow[],
  foldedIds: ReadonlySet<string>,
): boolean {
  const calls = rows
    .filter(
      (row): row is ActivityRow =>
        row.kind === "activity" && foldedIds.has(row.id),
    )
    .flatMap((row) => row.steps)
    .filter((step) => step.tool !== "reasoning");
  return calls.length > 0 && calls.every((step) => step.status === "failed");
}

function lastImageOf(body: readonly TranscriptMessage[]): Turn["image"] {
  for (const message of body.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (!isStepPart(part)) {
        if (isUnmadeImage(part)) {
          return part;
        }
      } else if (
        part.shows?.kind === "generated" &&
        part.shows.path !== undefined
      ) {
        return "made";
      }
    }
  }
  return undefined;
}

/** What came of videos, as the notes among these messages tell it. */
function videoOutcomesIn(
  messages: readonly TranscriptMessage[],
): SessionMessageDataPart.VideoOutcome[] {
  return messages.flatMap((message) =>
    message.role === "user"
      ? message.parts.flatMap((part) =>
          part.type === "data-videoEvent" ? part.data.videos : [],
        )
      : [],
  );
}

function openerOf(message: TranscriptMessage): TurnOpener {
  const opener: TurnOpener = {
    chips: [],
    files: [],
    folders: [],
    joinedMidTurn: joinedMidTurn(message),
    message,
    notes: [],
  };
  for (const part of message.parts) {
    switch (part.type) {
      case "text": {
        if (part.text.trim() !== "" || part.state === "streaming") {
          opener.text = part;
        }
        break;
      }
      case "data-attachments": {
        opener.files = part.data.files;
        opener.folders = part.data.folders ?? [];
        if (part.data.picked) {
          opener.picked = part.data.picked;
        }
        break;
      }
      case "data-fromChat": {
        opener.fromChat = part.data;
        break;
      }
      case "data-viewContext": {
        opener.chips = part.data.attached ?? [];
        break;
      }
      case "data-actions":
      case "data-adminAskOpen":
      case "data-appEvent":
      case "data-asks":
      case "data-backgroundProcesses":
      case "data-bookmarkChanges":
      case "data-branchedFrom":
      case "data-browserStatus":
      case "data-chatChanges":
      case "data-chatContext":
      case "data-checklistTicks":
      case "data-closedCards":
      case "data-contextRollover":
      case "data-dateChange":
      case "data-diskSpace":
      case "data-environmentChange":
      case "data-fileChanges":
      case "data-fileVersions":
      case "data-folderChanges":
      case "data-folderSkills":
      case "data-groupLayout":
      case "data-guideStep":
      case "data-intent":
      case "data-jobEvent":
      case "data-layoutChanges":
      case "data-linkedTabs":
      case "data-listAnswer":
      case "data-maxSteps":
      case "data-memory":
      case "data-messageAction":
      case "data-messageGap":
      case "data-messageSend":
      case "data-modelAnswered":
      case "data-modelChange":
      case "data-movedFrom":
      case "data-openQuestions":
      case "data-openedByApp":
      case "data-outputLimit":
      case "data-pageTakeover":
      case "data-permissionAnswer":
      case "data-printAnswer":
      case "data-project":
      case "data-projectMentions":
      case "data-projects":
      case "data-questionAnswer":
      case "data-ratingCard":
      case "data-replyQuestion":
      case "data-requestFailure":
      case "data-requestNote":
      case "data-schedule":
      case "data-scheduledRun":
      case "data-settingChanges":
      case "data-setupChanges":
      case "data-setupNews":
      case "data-signedIn":
      case "data-skillMentions":
      case "data-startedFromChat":
      case "data-stepFacts":
      case "data-suggestions":
      case "data-summarizing":
      case "data-taskEvent":
      case "data-toolResultsCleared":
      case "data-turnEndLayout":
      case "data-unknown":
      case "data-videoEvent":
      case "data-workSummary":
      case "data-workspaceInstructions":
      case "source-document":
      case "source-url":
      case "step":
      case "tool-ask_permission":
      case "tool-bash":
      case "tool-choose":
      case "tool-connect_app":
      case "tool-edit_file":
      case "tool-generate_image":
      case "tool-generate_video":
      case "tool-load_skill":
      case "tool-offer_feedback":
      case "tool-pick_files":
      case "tool-read_file":
      case "tool-send_to_user":
      case "tool-unavailable":
      case "tool-web_fetch":
      case "tool-web_search":
      case "tool-write_file":
      default: {
        if (isDataRow(part) && drawsNote(part)) {
          opener.notes.push(part);
        }
      }
    }
  }
  return opener;
}

/**
 * A turn's rows and what its fold covers. Words said between calls stay where
 * they were said while the turn is open; once its work folds, they move into
 * the run they were said in, out of sight behind the fold. Words sent to be
 * read whole stay where they are. Where that changes the rows, `unfolded` is
 * the rows before it, for while the turn is still to fold.
 */
function foldedTurnRows(
  plainRows: TurnRow[],
  body: readonly TranscriptMessage[],
  options: BuildOptions,
  {
    correctedFrom,
    phase,
  }: {
    correctedFrom: string | undefined;
    phase: "done" | "interrupted" | "working";
  },
): {
  rows: TurnRow[];
  folded: ReturnType<typeof foldedRows>;
  unfolded?: NonNullable<Turn["unfolded"]>;
} {
  const { cutAcross } = options;
  const settle = (rows: TurnRow[]) => {
    if (phase === "done" && !cutAcross) {
      markDeadEnd(rows);
    }
    return {
      rows,
      folded: correctedFoldedRows(rows, { correctedFrom, cutAcross, phase }),
    };
  };
  const plain = settle(plainRows);
  if (plain.folded.ids.size === 0) {
    return plain;
  }
  const tucked = settle(rowsOf(body, options, { tucksWords: true }));
  if (tucked.folded.ids.size === 0) {
    return plain;
  }
  return tucked.rows.length === plain.rows.length
    ? tucked
    : {
        ...tucked,
        unfolded: { foldedRowIds: plain.folded.ids, rows: plain.rows },
      };
}

function rowsOf(
  body: readonly TranscriptMessage[],
  {
    askedVideos,
    continuesAt,
    isLive,
    fileOf,
    lastMessage,
    ownProjects,
    writtenPast,
  }: BuildOptions,
  { tucksWords }: { tucksWords: boolean },
): TurnRow[] {
  const rows: TurnRow[] = [];
  const facts = factsByStep(body);
  let open: ActivityRow | undefined;
  // A model that retries a failed command says its line again first, and the
  // second copy is the same words twice.
  let lastSaid: string | undefined;

  // The activity the words at the end of `rows` were said after: in a turn
  // whose work folds, the next call takes them into it and joins it.
  let saidAfter: ActivityRow | undefined;

  const stepInto = (step: StepPart, { isRunEnd }: { isRunEnd: boolean }) => {
    const at = saidAfter ? rows.indexOf(saidAfter) : -1;
    const words = rows.slice(at + 1);
    if (
      tucksWords &&
      saidAfter &&
      !isRunEnd &&
      !words.some(isSentRow) &&
      words.every((row) => row.kind === "text")
    ) {
      rows.splice(at + 1);
      for (const row of words) {
        saidAfter.said.push({ before: saidAfter.steps.length, part: row.part });
      }
      open = saidAfter;
    }
    saidAfter = undefined;
    if (open) {
      if (step.activity !== undefined) {
        open.title = step.activity;
      }
    } else {
      open = newActivity(step);
      rows.push(open);
    }
    addStep(open, step, facts.get(step.metadata.id), fileOf, ownProjects);
  };

  // The videos calls asked for and the clips that came, until something is
  // drawn after them: they go under the first words, which say what they are,
  // or above the work that comes first.
  let asked: StepPart[] = [];
  let came: Extract<TurnRow, { kind: "videos" }> | undefined;
  let isWriting = false;
  const placeVideos = () => {
    const [first, ...others] = asked.filter((step) => !isRunningStep(step));
    for (const step of asked.filter(isRunningStep)) {
      stepInto(step, { isRunEnd: false });
    }
    const placed: TurnRow[] = [];
    if (first) {
      placed.push({
        id: `videos-${first.metadata.id}`,
        kind: "video-spaces",
        steps: [first, ...others].map((step) => {
          const measured = facts.get(step.metadata.id);
          return { ...step, ...(measured && { facts: measured }) };
        }),
      });
    }
    if (came) {
      placed.push(came);
    }
    if (placed.length > 0) {
      open = undefined;
      saidAfter = undefined;
      rows.push(...placed);
    }
    asked = [];
    came = undefined;
  };

  for (const [index, message] of body.entries()) {
    if (message.role === "user") {
      // A wake. What it says is the app's, and what comes of it is the reply,
      // which may well be the same words as before it.
      placeVideos();
      open = undefined;
      saidAfter = undefined;
      lastSaid = undefined;
      for (const part of message.parts) {
        if (part.type === "data-videoEvent") {
          const made = part.data.videos.filter(
            ({ status }) => status === "made",
          );
          if (made.length > 0) {
            came = {
              id: `videos-${part.metadata.id}`,
              kind: "videos",
              videos: [...(came?.videos ?? []), ...made],
            };
          }
          if (made.length === part.data.videos.length) {
            continue;
          }
        }
        if (isDataRow(part) && drawsNote(part)) {
          rows.push({
            ...(message === continuesAt && { continues: true }),
            id: part.metadata.id,
            kind: "note",
            part,
          });
        }
      }
      continue;
    }
    if (correctsReply(body, index)) {
      // The reply it corrects stays words of its own, out of its run.
      open = undefined;
      saidAfter = undefined;
    }
    const next = body[index + 1];
    const isLastMessage = message.id === lastMessage?.id;
    const isLatestAttempt =
      isLastMessage ||
      (next?.id === lastMessage?.id &&
        next?.role === "assistant" &&
        !next.metadata.error &&
        next.parts.length === 0);
    const outcome = errorOutcomeOf(message, {
      isLive,
      lastMessageId: lastMessage?.id,
      next,
    });
    // Its words went with it: the retry says them whole.
    const retriedAway = outcome?.cause.startsWith("Retried:") === true;
    for (const part of message.parts) {
      if (part.type === "text") {
        if (retriedAway || saysNothing(part.text)) {
          continue;
        }
        const kept = withoutRepeat(part, lastSaid);
        if (!kept) {
          continue;
        }
        lastSaid = part.text.trim();
        saidAfter = open ?? saidAfter;
        open = undefined;
        rows.push({ id: kept.metadata.id, kind: "text", part: kept });
        // Under words still being written nothing shows, so they wait for the end.
        isWriting = isLive && kept.state === "streaming";
        if (!isWriting) {
          placeVideos();
        }
      } else if (isStepPart(part)) {
        // One going on is Thinking, and one that ended leaves nothing behind.
        if (isThought(part)) {
          continue;
        }
        // The agent is still writing what to call it, so there is no work to
        // name yet: the line goes on saying what it said.
        if (isLive && part.isNaming) {
          continue;
        }
        if (
          part.tool === "tool-generate_video" &&
          (isRunningStep(part) ||
            (part.video &&
              (!part.video.cutOff || askedVideos.has(part.metadata.id))))
        ) {
          asked.push(part);
          continue;
        }
        placeVideos();
        // A message to another chat is a line of its own, in the place of the
        // call that sent it. One sent after the call moved to the background,
        // or by a call that ended in an error, goes under the call.
        const messages = part.chatMessagesSent ?? [];
        const messagesUnder =
          facts.get(part.metadata.id)?.chatMessagesSent ?? [];
        const pushMessages = (
          sentMessages: ChatMessageSent[],
          from: number,
        ) => {
          if (sentMessages.length === 0) {
            return;
          }
          open = undefined;
          saidAfter = undefined;
          rows.push(
            ...sentMessages.map((sentMessage, at) => ({
              id: `message-${part.metadata.id}-${(from + at).toString()}`,
              kind: "chat-message" as const,
              message: sentMessage,
            })),
          );
        };
        pushMessages(messages, 0);
        const started = part.startedTasks ?? [];
        const sent = part.sentTasks ?? [];
        // A call that starts a task or sends one work is its card from the
        // moment its command arrives. One that ended reaching no task (a
        // refusal, its help, a send from before sends named their message)
        // is a step like any other.
        const pending =
          started.length === 0 &&
          sent.length === 0 &&
          part.startsTask !== undefined &&
          (part.status === "queued" ||
            part.status === "running" ||
            part.status === "writing");
        if (started.length === 0 && sent.length === 0 && !pending) {
          if (messages.length === 0) {
            stepInto(part, {
              isRunEnd: endsRun(part, message, next),
            });
          }
          pushMessages(messagesUnder, messages.length);
          continue;
        }
        // A task's card stands for the call that started it or sent it work,
        // and ends the activity above it. Calls after it open a new row.
        open = undefined;
        const startedAt = part.metadata.startedAt ?? part.metadata.createdAt;
        const step = part.metadata.id;
        const name = started.length === 1 ? part.startsTask?.name : undefined;
        const work = part.activity !== undefined && { activity: part.activity };
        const cards: TurnRow[] = [
          ...started.map((sessionId) => ({
            ...work,
            id: sessionId,
            kind: "task" as const,
            ...(name !== undefined && { name }),
            sessionId,
            startedAt,
            step,
          })),
          ...sent.map(({ messageId, sessionId }) => ({
            ...work,
            from: messageId,
            id: messageId,
            kind: "task" as const,
            sessionId,
            startedAt,
            step,
          })),
        ];
        const [first, ...rest] = pending
          ? [
              {
                ...work,
                id: step,
                kind: "task" as const,
                ...(part.startsTask?.name !== undefined && {
                  name: part.startsTask.name,
                }),
                startedAt,
                step,
              },
            ]
          : cards;
        if (first) {
          rows.push({ ...first, id: step }, ...rest);
        }
        pushMessages(messagesUnder, messages.length);
      } else if (isAsk(part)) {
        placeVideos();
        open = undefined;
        rows.push({
          id: part.metadata.id,
          isOpen: stillAsks(part, body.slice(index + 1), writtenPast),
          kind: "ask",
          part,
        });
      } else if (
        isDataRow(part) &&
        part.type !== "data-modelChange" &&
        drawsNote(part)
      ) {
        // What a turn did is recorded once it is over, after the card it
        // ended on, and happened before that card asked anything.
        const before = rows.findLastIndex((row) => !isCardOf(row, message));
        rows.splice(before + 1, 0, {
          id: part.metadata.id,
          kind: "note",
          part,
        });
      }
    }
    if (outcome && outcome.draws !== "none") {
      placeVideos();
      open = undefined;
      rows.push({
        draws: outcome.draws,
        id: `error-${message.id}`,
        isLastMessage,
        isLatestAttempt,
        kind: "error",
        message,
      });
    }
    if (
      !isLive &&
      isLastMessage &&
      endedOnClosedCall(message) &&
      !rows.some((row) => row.kind === "ask" && row.isOpen)
    ) {
      placeVideos();
      rows.push({
        draws: "cut-off",
        id: `error-${message.id}`,
        isLastMessage,
        isLatestAttempt,
        kind: "error",
        message,
      });
    }
    // Recorded on the reply that failed by the run that asks another model, so
    // it goes under all the reply says, its error included.
    for (const part of message.parts) {
      if (part.type === "data-modelChange" && drawsNote(part)) {
        open = undefined;
        rows.push({ id: part.metadata.id, kind: "note", part });
      }
    }
  }
  if (!isLive) {
    placeVideos();
  } else if (!isWriting) {
    // With nothing after them yet, their calls are what the agent is on.
    for (const step of asked) {
      stepInto(step, { isRunEnd: true });
    }
  }
  return rows;
}

/** Whether a row is a card this message put up. */
function isCardOf(row: TurnRow, message: TranscriptMessage): boolean {
  return row.kind === "ask" && row.part.metadata.messageId === message.id;
}

/** A row beside the turn's work and words: what happened, or a video it asked for. */
export function isAside(row: TurnRow): boolean {
  return (
    row.kind === "note" || row.kind === "video-spaces" || row.kind === "videos"
  );
}

/** Words the agent sent to be read whole (`send_to_user`), which its reply does not say again. */
function isSentRow(row: TurnRow): boolean {
  return row.kind === "text" && row.part.metadata.sentBy !== undefined;
}

/**
 * A video's space, a clip that came, or a message to another chat: always in
 * view, whatever its turn folds.
 */
function staysInView(row: TurnRow): boolean {
  return (
    row.kind === "chat-message" ||
    row.kind === "video-spaces" ||
    row.kind === "videos"
  );
}

/**
 * The note at the end of a session that offers to go on: the app closed on
 * the chat's tasks alone, or before the chat heard of one, its last reply
 * being finished or its last message one nothing had answered. A reply that was cut off too, or that failed,
 * offers it on its own row.
 */
function noteToContinueAt(
  messages: readonly TranscriptMessage[],
): TranscriptMessage | undefined {
  const note = messages.at(-1);
  const last = lastBeforeClosing(messages);
  return note &&
    last &&
    (isAppClosedNote(note) || isFoundAtLaunchNote(note)) &&
    !hasError(last) &&
    !endedOnClosedCall(last)
    ? note
    : undefined;
}

/**
 * Whether a reply asked for a call the app closed on. The reply itself was
 * finished by then, so it has no error to say so.
 */
function endedOnClosedCall(
  message: TranscriptMessage,
): message is TranscriptMessage & { role: "assistant" } {
  return (
    message.role === "assistant" &&
    message.metadata.error === undefined &&
    message.parts.some((part) => part.type === "step" && part.appClosed)
  );
}

/**
 * Whether the agent's run stopped on this call, as far as the messages so
 * far say: nothing follows it in its message, and the agent has not started
 * another step after it. The run that stops on a card (a print) never does,
 * so the words before it stay the reply to it; a run that goes on keeps its
 * words in view until the next step starts.
 */
function endsRun(
  step: StepPart,
  message: TranscriptMessage,
  next: TranscriptMessage | undefined,
): boolean {
  const after = message.parts.slice(message.parts.indexOf(step) + 1);
  return (
    !after.some((part) => part.type === "text" || isStepPart(part)) &&
    next?.role !== "assistant"
  );
}

function isThought(step: StepPart): boolean {
  return step.tool === "reasoning";
}

function newActivity(step: StepPart): ActivityRow {
  return {
    apps: [],
    files: [],
    id: step.metadata.id,
    imageModels: [],
    kind: "activity",
    projects: [],
    said: [],
    sites: [],
    startedAt: step.metadata.startedAt ?? step.metadata.createdAt,
    steps: [],
    ...(step.activity !== undefined && { title: step.activity }),
  };
}

function addStep(
  row: ActivityRow,
  step: StepPart,
  facts: SessionMessageDataPart.StepFactsDataPart | undefined,
  fileOf: PersonFileOf,
  ownProjects: readonly string[],
) {
  const page = facts?.page && stepShowsPage(facts.page);
  const files = onlyPersonFiles(filesOf(step, facts), fileOf);
  const { projects: _, ...rest } = step;
  const projects = otherProjects([step], ownProjects);
  row.steps.push({
    ...rest,
    ...(facts && { facts }),
    ...(files.length > 0 && { files }),
    ...(projects.length > 0 && { projects }),
    ...(page && { shows: page }),
  });
  const endedAt = step.metadata.endedAt;
  if (endedAt && (!row.endedAt || endedAt > row.endedAt)) {
    row.endedAt = endedAt;
  }
  if (files.length > 0) {
    row.files = onlyPersonFiles([...row.files, ...files], fileOf);
  }
  if (step.sites) {
    // Added after what is there and never taken out, so a row at work only grows.
    const searched = firstSearched(
      row.steps.flatMap((each) => each.sites ?? []),
    );
    row.sites = unique([...row.sites, ...searched]);
  }
  if (step.imageModels) {
    row.imageModels = addImageModels(row.imageModels, step.imageModels);
  }
  row.projects = unique([...row.projects, ...projects]);
  if (step.readsHealth) {
    row.readsHealth = true;
  }
  if (!facts) {
    return;
  }
  if (facts.imageModels) {
    row.imageModels = addImageModels(row.imageModels, facts.imageModels);
  }
  row.apps = unique([...row.apps, ...facts.apps.map((call) => call.app)]);
  row.sites = unique([...row.sites, ...facts.hosts]);
}

/**
 * The page a shell call's browser commands drove, as the browser bridge
 * recorded it in the call's facts as each began.
 */
function stepShowsPage({
  changesPage,
  url,
}: NonNullable<SessionMessageDataPart.StepFactsDataPart["page"]>): StepShows {
  return { changesPage, kind: "page", ...(url !== undefined && { url }) };
}

function factsByStep(body: readonly TranscriptMessage[]) {
  const facts = new Map<
    StoreId.Part,
    SessionMessageDataPart.StepFactsDataPart
  >();
  for (const message of body) {
    for (const part of message.parts) {
      if (part.type === "data-stepFacts") {
        facts.set(part.data.step, part.data);
      }
    }
  }
  return facts;
}

function isDataRow(part: TranscriptPart): part is SessionMessagePart.DataPart {
  return (
    part.type.startsWith("data-") &&
    part.type !== "data-ratingCard" &&
    part.type !== "data-stepFacts" &&
    part.type !== "data-workSummary"
  );
}

/** The card asking how a turn went, unless the person closed it. */
function isShownRatingCard(part: TranscriptPart): part is RatingCardPart {
  return part.type === "data-ratingCard" && part.data.outcome !== "dismissed";
}

/**
 * Whether a card still waits on the person, read from what the turn went on to
 * record: a question not answered yet, a feedback offer neither sent nor turned
 * down, or a sign-in with an app on its card not settled yet. What a sign-in asked is on its call whatever became of it, so
 * the events after it are what say it is over.
 */
function stillAsks(
  part: SessionMessagePart.ToolPart,
  later: readonly TranscriptMessage[],
  writtenPast: boolean,
): boolean {
  switch (part.type) {
    case "tool-choose": {
      // The call ends as the card goes up and the answer is written onto it;
      // a message the person typed after it closes it, answered in that
      // reply, which the call records once its computer has read it.
      return (
        !writtenPast &&
        (part.state !== "output-available" ||
          (chooseAnswer(part.output) === undefined &&
            !chooseInReply(part.output)))
      );
    }
    case "tool-connect_app": {
      if (part.state !== "output-available") {
        return true;
      }
      const settled = later.flatMap(appsSettledBy);
      return askedOnCard(part.output).some(
        (app) =>
          !settled.some((event) =>
            event.event === "removed"
              ? event.slug === app.slug
              : isSameRow(event, app),
          ),
      );
    }
    case "tool-offer_feedback": {
      return (
        !writtenPast &&
        part.state === "output-available" &&
        part.output.offered &&
        part.output.outcome === undefined
      );
    }
    case "tool-ask_permission":
    case "tool-bash":
    case "tool-edit_file":
    case "tool-generate_image":
    case "tool-generate_video":
    case "tool-load_skill":
    case "tool-pick_files":
    case "tool-read_file":
    case "tool-send_to_user":
    case "tool-unavailable":
    case "tool-web_fetch":
    case "tool-web_search":
    case "tool-write_file": {
      return false;
    }
  }
}

/**
 * A message's events that finish with an app, or with one further thing a
 * card asked of it. A failed sign-in leaves its card up
 * to try again, and other news of an app leaves the question of signing in open.
 */
function appsSettledBy(
  message: TranscriptMessage,
): SessionMessageDataPart.AppEventDataPart["events"] {
  return message.parts.flatMap((part) =>
    part.type === "data-appEvent"
      ? part.data.events.filter(
          ({ event }) =>
            event === "connected" ||
            event === "declined" ||
            event === "removed",
        )
      : [],
  );
}

function isAsk(part: TranscriptPart): part is SessionMessagePart.ToolPart {
  return (
    part.type === "tool-choose" ||
    part.type === "tool-connect_app" ||
    (part.type === "tool-offer_feedback" && !isAskedOffer(part))
  );
}

/**
 * A card the person asked for, to send what the agent answers, or one to
 * suggest an app that has done its work. The agent puts it up before its last
 * words, so it is kept out of the rows and goes under them, where it stays
 * once settled.
 */
function isAskedOffer(part: TranscriptPart): part is AskedOfferPart {
  return (
    part.type === "tool-offer_feedback" &&
    part.state === "output-available" &&
    part.output.offered &&
    (part.output.asked === true || part.output.suggestion !== undefined)
  );
}

/**
 * Whether a note draws a row. Telling the agent what happened is not telling
 * the person: an app's or a task's news reaches them as the reply, unless
 * nothing is going to reply to it.
 */
function drawsNote(part: SessionMessagePart.DataPart): boolean {
  if (dataPartVisibility(part) !== "always") {
    return false;
  }
  switch (part.type) {
    case "data-appEvent":
    // Drawn after the turn's footer.
    case "data-branchedFrom":
    // Drawn with the message it came on.
    case "data-fromChat": {
      return false;
    }
    // A message the person sent has it in the line above; a wake or a failed
    // reply, which nothing sits over, has it as a row.
    case "data-modelChange": {
      return isModelSwitch(part.data);
    }
    case "data-taskEvent": {
      return isTaskNoteShown(part.data);
    }
    case "data-actions":
    case "data-adminAskOpen":
    case "data-asks":
    case "data-attachments":
    case "data-backgroundProcesses":
    case "data-bookmarkChanges":
    case "data-browserStatus":
    case "data-chatChanges":
    case "data-chatContext":
    case "data-checklistTicks":
    case "data-closedCards":
    case "data-contextRollover":
    case "data-dateChange":
    case "data-diskSpace":
    case "data-environmentChange":
    case "data-fileChanges":
    case "data-fileVersions":
    case "data-folderChanges":
    case "data-folderSkills":
    case "data-groupLayout":
    case "data-guideStep":
    case "data-intent":
    case "data-jobEvent":
    case "data-layoutChanges":
    case "data-linkedTabs":
    case "data-listAnswer":
    case "data-maxSteps":
    case "data-memory":
    case "data-messageAction":
    case "data-messageGap":
    case "data-messageSend":
    case "data-modelAnswered":
    case "data-movedFrom":
    case "data-openQuestions":
    case "data-openedByApp":
    case "data-outputLimit":
    case "data-pageTakeover":
    case "data-permissionAnswer":
    case "data-printAnswer":
    case "data-project":
    case "data-projectMentions":
    case "data-projects":
    case "data-questionAnswer":
    case "data-ratingCard":
    case "data-replyQuestion":
    case "data-requestFailure":
    case "data-requestNote":
    case "data-schedule":
    case "data-scheduledRun":
    case "data-settingChanges":
    case "data-setupChanges":
    case "data-setupNews":
    case "data-signedIn":
    case "data-skillMentions":
    case "data-startedFromChat":
    case "data-stepFacts":
    case "data-suggestions":
    case "data-summarizing":
    case "data-toolResultsCleared":
    case "data-turnEndLayout":
    case "data-unknown":
    case "data-videoEvent":
    case "data-viewContext":
    case "data-workSummary":
    case "data-workspaceInstructions": {
      return true;
    }
  }
}

/**
 * The words with what the turn already said taken off the front, and nothing
 * while words still arriving are only the start of what it said: drawn, a line
 * said again would type itself out and vanish as it finished.
 */
function withoutRepeat(
  part: SessionMessagePart.TextPart,
  lastSaid: string | undefined,
): SessionMessagePart.TextPart | undefined {
  const said = part.text.trim();
  if (lastSaid === undefined) {
    return part;
  }
  if (part.state === "streaming" && lastSaid.startsWith(said)) {
    return undefined;
  }
  if (!said.startsWith(lastSaid)) {
    return part;
  }
  const rest = said.slice(lastSaid.length).trim();
  return rest === "" ? undefined : { ...part, text: rest };
}

/**
 * Whether words say nothing, so far or at all: blank, or only fence marks, which
 * a model that opened a code block and stopped leaves behind. They draw no row
 * until they say something, so a reply starting changes nothing on the page.
 */
function saysNothing(text: string): boolean {
  return /^[\s`~]*$/.test(text);
}

/**
 * A turn something ended before it finished: the person's Stop, a failure, or
 * the app closing on a call.
 */
function wasInterrupted(
  replies: readonly SessionMessage.Assistant[],
  rows: readonly TurnRow[],
): boolean {
  return (
    replies.at(-1)?.metadata.error !== undefined ||
    rows.some(
      (row) =>
        (row.kind === "activity" && isRunningRow(row)) ||
        (row.kind === "error" && row.draws === "cut-off"),
    )
  );
}

function isRunningStep(step: StepPart): boolean {
  return (
    step.status === "writing" ||
    step.status === "running" ||
    step.status === "queued"
  );
}

/** Marks the activity a finished turn's last step was blocked in, when only words come after it. */
function markDeadEnd(rows: readonly TurnRow[]): void {
  const drawn = rows.filter((row) => !isAside(row));
  const last = drawn.findLast((row) => row.kind !== "text");
  if (
    drawn.at(-1)?.kind === "text" &&
    last?.kind === "activity" &&
    last.steps.findLast((step) => step.tool !== "reasoning")?.blocked
  ) {
    last.endsBlocked = true;
  }
}

function isRunningRow(row: ActivityRow): boolean {
  return row.steps.some(isRunningStep);
}

/**
 * Which rows the Worked row stands for: all of a turn's work or none of it.
 * It folds only when nothing in it is left to read, so the reply after it is
 * the whole of what the person needs: the turn finished on its own with
 * words, no message cut across it, and every row between the first piece of
 * work and the reply is a finished step, a card already answered, the
 * person's own answer to the work, words said along the way, or a row that
 * draws nothing. A note, an error, a task, a step still running or a card
 * still waiting keeps the whole turn open. What the agent said before it did
 * anything answers the message at once, so it stays above the fold. Notes
 * under the reply (what the turn did to the person's setup or chats) are
 * outside the work and stay in view, so they keep nothing open. A video's
 * space, a clip that came, a message to another chat, or words sent to be read
 * whole stay in view wherever they are.
 */
function foldedRows(
  all: readonly TurnRow[],
  {
    cutAcross,
    phase,
  }: { cutAcross: boolean; phase: "done" | "interrupted" | "working" },
): { ids: ReadonlySet<string>; lineAt: string | undefined } {
  const none = { ids: new Set<string>(), lineAt: undefined };
  const abovePrint = replyAbovePrint(all);
  const reply = abovePrint ?? all.findLastIndex((row) => row.kind === "text");
  const rows =
    abovePrint !== undefined || all.slice(reply + 1).every(isAside)
      ? all.slice(0, reply + 1)
      : all;
  const isWork = (row: TurnRow) =>
    row.kind === "activity" || row.kind === "ask" || isAnswerNote(row);
  const firstWork = rows.findIndex(isWork);
  const lastWork = rows.findLastIndex(isWork);
  if (
    cutAcross ||
    phase !== "done" ||
    firstWork === -1 ||
    rows.at(-1)?.kind !== "text"
  ) {
    return none;
  }
  const work = rows.slice(firstWork, lastWork + 1);
  // A capacity wait the turn went past keeps its row for the turn's shape,
  // and says nothing wherever it is.
  const drawsNothing = (row: TurnRow) =>
    row.kind === "error" && row.draws === "nothing";
  const readsAsWords = (row: TurnRow) =>
    row.kind === "text" || staysInView(row) || drawsNothing(row);
  const isSettled = (row: TurnRow) =>
    readsAsWords(row) ||
    isFoldableNote(row) ||
    (row.kind === "ask" && !row.isOpen) ||
    // A blocked step is there to read, never folded away.
    (row.kind === "activity" &&
      !isRunningRow(row) &&
      !row.steps.some((step) => step.blocked));
  if (
    !rows
      .slice(0, firstWork)
      .every((row) => readsAsWords(row) || isSwitchNote(row)) ||
    !work.every(isSettled) ||
    !rows
      .slice(lastWork + 1)
      .every((row) => readsAsWords(row) || isFoldableNote(row))
  ) {
    return none;
  }
  return {
    ids: new Set(
      work
        .filter((row) => !staysInView(row) && !isSentRow(row))
        .map((row) => row.id),
    ),
    lineAt: work[0]?.id,
  };
}

/**
 * Whether the step at `index` follows one that ended the turn with words:
 * the one step a reply whose links open nothing gets to correct them
 * (`endOfTurnNote`), since no other step comes after a finished reply.
 */
function correctsReply(
  body: readonly TranscriptMessage[],
  index: number,
): boolean {
  const before = body[index - 1];
  return (
    body[index]?.role === "assistant" &&
    before?.role === "assistant" &&
    before.metadata.error === undefined &&
    before.metadata.finishReason === "stop"
  );
}

/**
 * The fold of a turn whose reply was corrected (`correctedFrom`, the first
 * step after the correction was asked for): the work up to the reply folds
 * as if the turn ended there, and the correction's own steps fold too, so the
 * reply and the follow-up under it both stay in view.
 */
function correctedFoldedRows(
  all: readonly TurnRow[],
  {
    correctedFrom,
    ...state
  }: {
    correctedFrom: string | undefined;
    cutAcross: boolean;
    phase: "done" | "interrupted" | "working";
  },
): { ids: ReadonlySet<string>; lineAt: string | undefined } {
  const at =
    correctedFrom === undefined
      ? -1
      : all.findIndex(
          (row) =>
            row.kind === "activity" &&
            row.steps.some((step) => step.metadata.id === correctedFrom),
        );
  if (at === -1) {
    return foldedRows(all, state);
  }
  const before = foldedRows(all.slice(0, at), state);
  const after = all.slice(at);
  const settled = after.every(
    (row) =>
      row.kind === "text" ||
      staysInView(row) ||
      (row.kind === "activity" &&
        !isRunningRow(row) &&
        !row.steps.some((step) => step.blocked)),
  );
  if (
    before.ids.size === 0 ||
    !settled ||
    after.findLast((row) => !staysInView(row))?.kind !== "text"
  ) {
    return { ids: new Set(), lineAt: undefined };
  }
  return {
    ids: new Set([
      ...before.ids,
      ...after.filter((row) => row.kind === "activity").map((row) => row.id),
    ]),
    lineAt: before.lineAt,
  };
}

/**
 * The words a print card went up under, when the turn ends on its answer: the
 * fold ends at them, and the print's row, its answer and what the agent said
 * of it stay in view under them.
 */
function replyAbovePrint(rows: readonly TurnRow[]): number | undefined {
  const answer = rows.findLastIndex(
    (row) => row.kind === "note" && row.part.type === "data-printAnswer",
  );
  const print = rows[answer - 1];
  if (
    answer === -1 ||
    print?.kind !== "activity" ||
    isRunningRow(print) ||
    print.steps.some((step) => step.blocked) ||
    !rows.slice(answer + 1).every((row) => row.kind === "text" || isAside(row))
  ) {
    return undefined;
  }
  const reply = answer - 2;
  return rows[reply]?.kind === "text" ? reply : undefined;
}

/**
 * The person's own answer to the work: a permission they gave or refused, or
 * a page they took over and gave back. Settings keeps the permission and the
 * reply says what came of it, so it is part of the work rather than something
 * left to read.
 */
function isAnswerNote(row: TurnRow): boolean {
  return (
    row.kind === "note" &&
    (row.part.type === "data-permissionAnswer" ||
      row.part.type === "data-pageTakeover")
  );
}

/**
 * A note saying what the work did, which neither keeps the turn open nor
 * stays out of its fold. A print's answer is the exception: it follows the
 * card the reply put up, so the reply stands above it rather than folding
 * with the work.
 */
function isFoldableNote(row: TurnRow): boolean {
  return row.kind === "note" && row.part.type !== "data-printAnswer";
}

/** A switch of model, which stays in view above the work it starts. */
function isSwitchNote(row: TurnRow): boolean {
  return row.kind === "note" && row.part.type === "data-modelChange";
}

function liveOf(
  rows: readonly TurnRow[],
  body: readonly TranscriptMessage[],
  first: TranscriptMessage,
): TurnLive | undefined {
  const thought = thoughtGoingOn(body);
  const summarizing = isSummarizing([first, ...body]);
  const opens = {
    ...(thought && { thought }),
    ...(summarizing && { summarizing }),
  };
  // An activity stays the working line between its calls, which is most of
  // its time: a browser's commands take a fraction of a second, with seconds of
  // the model thinking between them, and a line flipping to Thinking for each
  // would only flicker. It says Thinking before there is any work to name.
  const last = rows.findLast((row) => !isAside(row));
  // A task's card is the turn's last work: what the chat runs after it is the
  // one line saying so (`shouldContinueAfterHandingOff`), which draws as its
  // words when they come. Thinking under the card would read as more work,
  // which a summary being written is.
  if (last?.kind === "task" && !summarizing) {
    return undefined;
  }
  if (last?.kind === "activity") {
    return {
      activityId: last.id,
      kind: "activity",
      since: lineBeganAt(first, body, last.id),
      ...opens,
    };
  }
  if (last?.kind === "text" && last.part.state === "streaming") {
    return { kind: "writing" };
  }
  return {
    kind: "thinking",
    since: lineBeganAt(first, body),
    ...opens,
  };
}

/**
 * The thought the last message ends on, when no words or call have followed
 * it. A wake that lands while the reply is unfinished does not end it.
 */
function thoughtGoingOn(
  body: readonly TranscriptMessage[],
): StepPart | undefined {
  const last = isReplyOpen(body)
    ? body.findLast((message) => message.role === "assistant")
    : body.at(-1);
  if (last?.role !== "assistant") {
    return undefined;
  }
  const part = last.parts.findLast(
    (each) => each.type === "text" || isStepPart(each),
  );
  return part && isStepPart(part) && isThought(part) ? part : undefined;
}

/**
 * When the working line began: when what came before it ended, which is
 * everything before its first call, or everything there is while it says
 * Thinking. The agent goes from one reply to the next in a turn without the
 * line starting over, a retry included.
 */
function lineBeganAt(
  first: TranscriptMessage,
  body: readonly TranscriptMessage[],
  firstCall?: StoreId.Part,
): Date {
  let latest = first.metadata.createdAt;
  const see = (at: Date | undefined) => {
    if (at && at > latest) {
      latest = at;
    }
  };
  for (const [index, message] of body.entries()) {
    if (!goesOnFromReply(body, index)) {
      see(message.metadata.createdAt);
    }
    for (const part of message.parts) {
      if (part.metadata.id === firstCall) {
        return latest;
      }
      if (!(isStepPart(part) && isThought(part))) {
        const { endedAt } = part.metadata;
        see(endedAt instanceof Date ? endedAt : undefined);
      }
    }
  }
  return latest;
}

/** Whether the agent went straight on to the message at `index` from the reply before it, rather than being started again on an error or a wake. */
function goesOnFromReply(
  body: readonly TranscriptMessage[],
  index: number,
): boolean {
  const before = body[index - 1];
  if (body[index]?.role !== "assistant" || before?.role !== "assistant") {
    return false;
  }
  const outcome = errorOutcomeOf(before, {
    isLive: true,
    lastMessageId: body.at(-1)?.id,
    next: body[index],
  });
  return outcome === undefined || outcome.cause.startsWith("Retried:");
}

/** When the last thing in these messages ended. */
function lastEventAt(messages: readonly TranscriptMessage[]): Date | undefined {
  let latest: Date | undefined;
  const see = (at: Date | undefined) => {
    if (at && (!latest || at > latest)) {
      latest = at;
    }
  };
  for (const message of messages) {
    see(message.metadata.createdAt);
    if (message.role === "assistant") {
      see(message.metadata.finishedAt);
    }
    for (const part of message.parts) {
      if (isStepPart(part) && isThought(part)) {
        continue;
      }
      const { endedAt } = part.metadata;
      see(endedAt instanceof Date ? endedAt : undefined);
    }
  }
  return latest;
}

/**
 * How long the turn worked: from its start to the end of its last activity,
 * or, in a turn with no activity that ended (only words and thinking), to
 * the turn's own end.
 */
function workedMs(
  rows: readonly TurnRow[],
  startedAt: Date,
  endedAt: Date | undefined,
): number {
  const ends = rows.flatMap((row) =>
    row.kind === "activity" && row.endedAt ? [row.endedAt.getTime()] : [],
  );
  const end = ends.length === 0 ? endedAt?.getTime() : Math.max(...ends);
  return end === undefined ? 0 : Math.max(0, end - startedAt.getTime());
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
