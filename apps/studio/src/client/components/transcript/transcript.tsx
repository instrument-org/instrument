import { displayLocale } from "@/client/lib/display-locale";
import {
  type ChatSeparator,
  chatSeparators,
} from "@/client/lib/chat-separators";
import { computerMoves } from "@/client/lib/computer-moves";
import { isEqual } from "radashi";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import {
  type CardFileVersion,
  cardFileVersions,
  linkedTabsOf,
  type ChatId,
  type PersonFiles,
  type StoreId,
  type TranscriptMessage,
  type ImageCard,
  imageCardOf,
  type VideoCard,
  videoCardOf,
  repliesOf,
  type Turn,
  workCardTurnOf,
  turnsOf,
  type TurnVideos,
  turnVideosOf,
  type TurnsCache,
} from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import {
  memo,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { MessageEditingContext } from "./message-editing";
import { type ComparedMessage } from "../reply-blocks/message-edits";

import { cn } from "@/client/lib/utils";
import { ChatBox, ChatBoxActions, ChatBoxHead } from "../chat-box";
import { ChatLine } from "../chat-line";
import { type RunAgain } from "../message-error";
import { Button } from "../ui/button";
import { MessageScrollerItem } from "../ui/message-scroller";
import { Spinner } from "../ui/spinner";
import { WarningMark } from "../warning-mark";
import {
  type TranscriptActions,
  TranscriptActionsContext,
} from "./transcript-actions";
import { CardFileVersionsContext } from "./card-file-versions-context";
import { LinkedTabsContext } from "./linked-tabs-context";
import {
  keptEditSources,
  MessageEditSourcesContext,
  keptRevisedMessages,
  RevisedMessagesContext,
} from "./message-edit-sources";
import { KeptOpen, KeptOpenContext, useKeptOpen } from "./kept-open";
import { type MovedCardsCache, withoutMovedCards } from "./moved-task-cards";
import { gapBetween, type RowKind, TURN_GAP } from "./row-gaps";
import { RunningLine } from "./running-line";
import { runningLineItems, type VideoSpacePlaces } from "./running-work";
import {
  useIsCardAway,
  useRunningWork,
  useTasks,
  useVideoIdsInTheMaking,
} from "./transcript-data";
import { stackedTurns } from "./message-stack";
import { firstKindOf, TurnView } from "./turn-view";
import {
  type WhenDoneActions,
  WhenDoneCluster,
  type WhenDoneMessage,
} from "./when-done-cluster";

/**
 * A session's transcript. The one way a chat or a task is drawn: a chat's turns
 * and a task's differ only in the task's first turns being its chat's, folded
 * behind one line, and its opener being its assignment.
 *
 * Everything drawn reads `turnsOf`, so what belongs together and what folds is
 * decided in one place, with the same messages always giving the same turns.
 */
export function Transcript({
  chatEnd,
  chatId,
  elsewhere,
  hasOlder = false,
  isAccountNoted = false,
  isCutOffInBar = false,
  isForHere = false,
  isLoadingOlder = false,
  isRunning,
  keptOpen: givenKeptOpen,
  messages,
  olderTurns,
  onBranch,
  onChooseModel,
  onContinue,
  onLoadOlder,
  onModelChange,
  onRetry,
  onRunAgain,
  onSendQueued,
  onUndoSend,
  personFiles,
  sessionId,
  turnKeys,
  whenDone,
}: {
  /**
   * Given for a chat's own conversation, whose end shows what of the chat
   * still runs once its turn has ended, and whose last reply's footer waits
   * for its tasks. `isWaiting`: a card waits for the person, which ends the
   * chat with nothing under it.
   */
  chatEnd?: { isWaiting: boolean };
  chatId: ChatId;
  /**
   * The chat's turn asked of another computer: the line at the chat's end
   * saying where it stands, and the message still waiting for it, which
   * Undo send takes back.
   */
  elsewhere?: { line: React.ReactNode; waiting?: StoreId.Message };
  /** There are earlier turns than these, asked for as the reader nears them. */
  hasOlder?: boolean;
  /** The chat's note gives the way past what Instrument's account stopped; see `TranscriptActions`. */
  isAccountNoted?: boolean;
  /** The bar over the reply box has what the app closed on; see `TranscriptActions`. */
  isCutOffInBar?: boolean;
  /** A message sent here and not answered yet is for this computer to answer. */
  isForHere?: boolean;
  isLoadingOlder?: boolean;
  /** The session is at work on its last turn, or about to be. */
  isRunning: boolean;
  /** What the reader opened in it, where that outlasts it (`KeptTranscript`). */
  keptOpen?: KeptOpen;
  messages: readonly TranscriptMessage[];
  /** How many turns are above these, room for which is left above them. */
  olderTurns?: number;
  /** Starts a new chat up to a reply; given only for a chat's own conversation. */
  onBranch?: (upTo: StoreId.Message) => Promise<void>;
  /** Opens the chat's model picker; failed replies offer no Change model without it. */
  onChooseModel?: () => void;
  onContinue?: () => void;
  onLoadOlder?: () => void;
  onModelChange?: (modelURI: AIGatewayModelURI.Type) => void;
  onRetry: (prompt: string) => void;
  /** Runs again from a reply that stopped short, which offers no Continue or Try again without it. */
  onRunAgain?: RunAgain;
  /** Stops the step in flight and sends a queued message; given only for a chat's own conversation. */
  onSendQueued?: (messageId: StoreId.Message) => void;
  /** Takes a queued message back into the reply box; given only for a chat's own conversation. */
  onUndoSend?: (messageId: StoreId.Message) => void;
  /** Which files are the person's, whose icons the work wears. */
  personFiles?: PersonFiles;
  sessionId: StoreId.Session;
  /** The key a turn is drawn under where it isn't its id. */
  turnKeys?: ReadonlyMap<string, string>;
  /** The messages waiting for the agent to be done, drawn at the end, and what can be done to them. */
  whenDone?: {
    actions: WhenDoneActions;
    messages: readonly WhenDoneMessage[];
  };
}) {
  const [cache] = useState<TurnsCache>(() => new Map());
  const [ownKeptOpen] = useState(() => new KeptOpen());
  const keptOpen = givenKeptOpen ?? ownKeptOpen;
  const videosInTheMaking = useVideoIdsInTheMaking();
  const [movedCards] = useState<MovedCardsCache>(() => new WeakMap());
  const tasks = useTasks();
  const recorded = turnsOf(
    messages,
    {
      isRunning,
      ...(personFiles && { personFiles }),
      sessionId,
      ...(videosInTheMaking && { videosInTheMaking }),
    },
    cache,
  );
  const turns = withoutMovedCards(recorded, tasks, movedCards);
  // What each turn is drawn with keeps its object while it is equal, so a
  // token streaming into the last reply leaves every other turn's memo whole.
  const [kept] = useState<KeptPerTurn>(() => ({
    editSources: new Map(),
    imageCards: new Map(),
    videoCards: new Map(),
    revised: { current: new Set() },
    separators: new Map(),
    versions: new Map(),
    videos: new Map(),
  }));
  const separators = useMemo(
    () =>
      keepEqual(
        kept.separators,
        chatSeparators(messages, computerMoves(turns, isForHere)),
      ),
    [isForHere, kept, messages, turns],
  );
  const fileVersions = useMemo(() => cardFileVersions(messages), [messages]);
  const versions = useMemo(
    () => keptTurnVersions(kept.versions, fileVersions, turns),
    [kept, fileVersions, turns],
  );
  const editSources = useMemo(
    () => keptEditSources(kept.editSources, turns),
    [kept, turns],
  );
  const revised = useMemo(
    () => keptRevisedMessages(kept.revised, turns, editSources),
    [kept, turns, editSources],
  );
  const actions = useStableActions({
    isAccountNoted,
    isCutOffInBar,
    isRunning,
    onBranch,
    onChooseModel,
    onModelChange,
    onRetry,
    onRunAgain,
    onSendQueued,
    onUndoSend,
    waitingElsewhere: elsewhere?.waiting,
  });
  const earlier = turns.filter((turn) => turn.inherited);
  const own = turns.filter((turn) => !turn.inherited);
  const last = turns.at(-1);
  const cardTurn = workCardTurnOf(turns);
  const isCardAway = useIsCardAway(
    turns.find((turn) => turn.id === cardTurn),
    sessionId,
  );
  const replies = repliesOf(turns);
  const imageCard = imageCardOf(turns);
  const imageCards = keepEqual(
    kept.imageCards,
    new Map(imageCard && [[imageCard.turnId, imageCard]]),
  );
  const videoCard = videoCardOf(turns);
  const videoCards = keepEqual(
    kept.videoCards,
    new Map(videoCard && [[videoCard.turnId, videoCard]]),
  );
  const videos = keepEqual(kept.videos, turnVideosOf(turns));
  const running = useRunningWork();
  // The last reply's footer and card wait for the chat's tasks, so the chat
  // never reads as finished while its work goes on.
  const isTaskRunning =
    chatEnd !== undefined && running.some((item) => item.kind === "task");
  const spaces = videoSpacesIn(turns, videos);
  const inLine = runningLineItems(running, last?.rows ?? [], spaces);
  const drawsRunningLine =
    chatEnd !== undefined &&
    !chatEnd.isWaiting &&
    !isRunning &&
    inLine.length > 0;
  const editing = use(MessageEditingContext)?.editing;
  const editedAt =
    editing === undefined
      ? -1
      : turns.findIndex((turn) => turn.opener?.message.id === editing);
  // Where a turn stopped at the step limit an earlier build had.
  const pausedAtMaxSteps =
    !isRunning && last?.replies.at(-1)?.metadata.finishReason === "max-steps";
  const hasWhenDone = whenDone !== undefined && whenDone.messages.length > 0;
  // The lines at the chat's end stand against the last turn as its next row,
  // or against one another; under messages that wait, as under any message.
  const repliedOn =
    chatEnd !== undefined &&
    !chatEnd.isWaiting &&
    !isRunning &&
    running.length === 0 &&
    !hasWhenDone &&
    elsewhere === undefined &&
    last?.phase === "done" &&
    last.answeredOn?.here === false &&
    replies.ends.get(last.id)?.hasFooter === true
      ? last.answeredOn
      : undefined;
  const isLineAtEnd =
    elsewhere?.line !== undefined ||
    drawsRunningLine ||
    repliedOn !== undefined;
  const followedBy = (turn: Turn): RowKind | undefined => {
    if (turn === last) {
      return isLineAtEnd && !hasWhenDone ? "line" : undefined;
    }
    const next = turns[turns.indexOf(turn) + 1];
    return next && replies.carriedOn.has(next.id)
      ? firstKindOf(next)
      : undefined;
  };
  const stacked = stackedTurns(turns, separators);
  const isStackedOver = (turn: Turn): boolean => {
    const next = turns[turns.indexOf(turn) + 1];
    return next !== undefined && stacked.has(next.id);
  };
  const drawTurn = (turn: Turn) => (
    <CardFileVersionsContext
      key={turnKeys?.get(turn.id) ?? turn.id}
      value={versions.get(turn.id)}
    >
      <MessageEditSourcesContext value={editSources.get(turn.id)}>
        <LinkedTabsContext value={turnLinkedTabs(turn)}>
          <TurnView
            chatId={chatId}
            hasCard={turn.id === cardTurn}
            imageCard={imageCards.get(turn.id)}
            videoCard={videoCards.get(turn.id)}
            followedBy={followedBy(turn)}
            isAboveRunningLine={turn === last && drawsRunningLine}
            isCardAway={turn.id === cardTurn && isCardAway}
            isFaded={
              editedAt === -1 || turns.indexOf(turn) < editedAt
                ? undefined
                : turns[editedAt] === turn
                  ? "work"
                  : "all"
            }
            isLast={turn === last}
            isStacked={stacked.has(turn.id)}
            isStackedOver={isStackedOver(turn)}
            carriesOn={replies.carriedOn.has(turn.id)}
            replyEnd={
              turn === last && isTaskRunning
                ? undefined
                : replies.ends.get(turn.id)
            }
            separator={turn.opener && separators.get(turn.opener.message.id)}
            sessionId={sessionId}
            turn={turn}
            videos={videos.get(turn.id)}
          />
        </LinkedTabsContext>
      </MessageEditSourcesContext>
    </CardFileVersionsContext>
  );
  return (
    <KeptOpenContext value={keptOpen}>
      <TranscriptActionsContext value={actions}>
        <RevisedMessagesContext value={revised}>
          {hasOlder && onLoadOlder && (
            <OlderTurns
              count={olderTurns}
              first={messages[0]?.id}
              held={own.filter((turn) => turn.opener).length}
              isLoading={isLoadingOlder}
              onNear={onLoadOlder}
            />
          )}
          {earlier.length > 0 && (
            <EarlierInTheChat count={messagesIn(earlier)}>
              {earlier.map(drawTurn)}
            </EarlierInTheChat>
          )}
          {own.map(drawTurn)}
          {hasWhenDone && (
            <MessageScrollerItem
              key="when-done"
              style={{ marginTop: gapBetween("words", "message") - TURN_GAP }}
            >
              <WhenDoneCluster
                actions={whenDone.actions}
                chatId={chatId}
                messages={whenDone.messages}
              />
            </MessageScrollerItem>
          )}
          {elsewhere?.line && (
            <MessageScrollerItem
              className="flex flex-col"
              key="elsewhere"
              style={{ marginTop: hasWhenDone ? 0 : -TURN_GAP }}
            >
              {elsewhere.line}
            </MessageScrollerItem>
          )}
          {repliedOn && (
            <MessageScrollerItem
              className="flex flex-col"
              key="replied-on"
              style={{ marginTop: -TURN_GAP }}
            >
              <ChatLine className="select-none" icon={<DesktopIcon />}>
                Replied on {repliedOn.name}
              </ChatLine>
            </MessageScrollerItem>
          )}
          {drawsRunningLine && (
            <MessageScrollerItem
              className="flex flex-col"
              key="running"
              style={{
                marginTop: hasWhenDone && !elsewhere?.line ? 0 : -TURN_GAP,
              }}
            >
              <RunningLine items={inLine} videoSpaces={spaces} />
            </MessageScrollerItem>
          )}
          {pausedAtMaxSteps && onContinue && (
            <MessageScrollerItem key="continue">
              <ChatBox role="alert">
                <ChatBoxHead
                  icon={<WarningMark className="size-4.5" />}
                  title="Instrument paused after working on its own for a while."
                />
                <ChatBoxActions>
                  <Button onClick={onContinue} size="compact" variant="brand">
                    Keep going
                  </Button>
                </ChatBoxActions>
              </ChatBox>
            </MessageScrollerItem>
          )}
        </RevisedMessagesContext>
      </TranscriptActionsContext>
    </KeptOpenContext>
  );
}

/** The turn each video's space is in, and whether that is in the chat's last reply. */
function videoSpacesIn(
  turns: readonly Turn[],
  videos: ReadonlyMap<StoreId.Message, TurnVideos>,
): VideoSpacePlaces {
  return new Map(
    turns.flatMap((turn) =>
      turn.rows.flatMap((row) =>
        row.kind === "video-spaces"
          ? row.steps.map(
              (step) =>
                [
                  step.metadata.id,
                  {
                    isInLastReply: videos.get(turn.id)?.isInLastReply ?? false,
                    turn: turn.id,
                  },
                ] as const,
            )
          : [],
      ),
    ),
  );
}

function messagesIn(turns: readonly Turn[]): number {
  return turns.reduce(
    (sum, turn) => sum + turn.replies.length + (turn.opener ? 1 : 0),
    0,
  );
}

/** A task's history, which its chat's messages are: folded, a click away. */
function EarlierInTheChat({
  children,
  count,
}: {
  children: React.ReactNode;
  count: number;
}) {
  const [isOpen = false, setIsOpen] = useKeptOpen("earlier");
  return (
    <>
      <MessageScrollerItem>
        <button
          className="flex w-full items-center gap-3 rounded-md text-xs text-muted-foreground hover:text-foreground"
          onClick={() => {
            setIsOpen(!isOpen);
          }}
          type="button"
        >
          <span className="h-px flex-1 bg-border" />
          Earlier in the chat · {count.toLocaleString(displayLocale)}{" "}
          {count === 1 ? "message" : "messages"}
          <CaretDownIcon
            className={cn(
              "-ml-2 size-3 transition duration-150",
              isOpen && "rotate-180",
            )}
          />
          <span className="h-px flex-1 bg-border" />
        </button>
      </MessageScrollerItem>
      {isOpen && children}
    </>
  );
}

/** The loader's own height, which the room above the turns held never goes under. */
const OLDER_TURNS_MIN_PX = 24;

/**
 * Stands above the first turn held for the turns not loaded yet: as tall as
 * their count times the average height of the turns held, so the scrollbar
 * is about the whole chat's length from the start. The height is taken again
 * only when the count changes (a page arrived, or the feed started over),
 * never as a turn streams or a message is sent.
 *
 * It asks for the page before as the reader nears it, and again after each
 * page that added turns while they are still near, so a reader who reached
 * it (a fling, the scrollbar's thumb taken to the top) is not left looking at
 * nothing; a page that failed or added nothing is asked for again only when
 * the reader comes near anew. The browser never anchors the reader's place
 * on it, so the turns on screen stay put as a page takes its share of it; at
 * a scroll position of 0, where the browser anchors nothing, the scroll owner
 * keeps the place.
 *
 * Memoized by hand, since the React Compiler leaves the transcript's own
 * element of it unmemoized, and it would render with every streamed update
 * and typed key.
 */
const OlderTurns = memo(function OlderTurns({
  count,
  first,
  held,
  isLoading,
  onNear,
}: {
  /** How many turns are above the first one held; unknown leaves only the loader. */
  count: number | undefined;
  /** The first message held, which every page that added turns changes. */
  first: StoreId.Message | undefined;
  /** How many turns are held, by the messages that open one. */
  held: number;
  isLoading: boolean;
  onNear: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ held, onNear });
  useLayoutEffect(() => {
    latest.current = { held, onNear };
  });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element) {
      element.style.height = `${roomFor(element, count, latest.current.held).toString()}px`;
    }
  }, [count]);
  // Pages load one after another, each quicker than a spinner waits to show,
  // so the spinner stays up from the first until 200 ms pass with none loading.
  const [isLoadingPages, setIsLoadingPages] = useState(isLoading);
  if (isLoading && !isLoadingPages) {
    setIsLoadingPages(true);
  }
  useEffect(() => {
    if (isLoading) {
      return;
    }
    const timeout = window.setTimeout(() => {
      setIsLoadingPages(false);
    }, 200);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [isLoading]);
  // The first message held when it last asked.
  const askedAt = useRef<StoreId.Message | undefined>(undefined);
  useEffect(() => {
    const element = ref.current;
    if (!element || isLoading) {
      return;
    }
    // A new observer says at once whether it is near. That asks only when a
    // page added turns since the last ask; any later word is the reader
    // coming near.
    let isFirst = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const asks = !isFirst || askedAt.current !== first;
        isFirst = false;
        if (entry?.isIntersecting && asks) {
          askedAt.current = first;
          latest.current.onNear();
        }
      },
      {
        root: element.closest("[data-slot=message-scroller-viewport]"),
        rootMargin: "600px 0px 0px 0px",
      },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [first, isLoading]);
  return (
    <div
      className="flex min-h-6 flex-col justify-end [overflow-anchor:none]"
      data-older-turns=""
      ref={ref}
    >
      {isLoadingPages && (
        // Mid-view while the room covers it, at its foot otherwise.
        <div className="sticky bottom-1/2 flex h-6 items-center justify-center">
          <Spinner className="size-3.5 text-muted-foreground" />
        </div>
      )}
    </div>
  );
});

/**
 * How tall the room above the turns held is for `count` more turns: from its
 * foot to the last turn's, over the `held` turns there, times `count`.
 */
function roomFor(
  element: HTMLElement,
  count: number | undefined,
  held: number,
): number {
  const rows = element.parentElement?.children ?? [];
  const last = [...rows].findLast(
    (row): row is HTMLElement =>
      row instanceof HTMLElement && row.dataset.turnId !== undefined,
  );
  if (count === undefined || held === 0 || !last) {
    return OLDER_TURNS_MIN_PX;
  }
  const span =
    last.offsetTop +
    last.offsetHeight -
    (element.offsetTop + element.offsetHeight);
  return Math.max(OLDER_TURNS_MIN_PX, Math.round((count * span) / held));
}

/** The actions as one object that never changes, calling the latest render's. */
function useStableActions(actions: TranscriptActions): TranscriptActions {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const [{ onBranch, onChooseModel, onSendQueued, onUndoSend, ...handlers }] =
    useState(() => ({
      onBranch: (upTo: StoreId.Message) =>
        latest.current.onBranch?.(upTo) ?? Promise.resolve(),
      onChooseModel: () => {
        latest.current.onChooseModel?.();
      },
      onModelChange: (modelURI: AIGatewayModelURI.Type) => {
        latest.current.onModelChange?.(modelURI);
      },
      onRetry: (prompt: string) => {
        latest.current.onRetry(prompt);
      },
      onRunAgain: (options?: { ifIdle: boolean }) => {
        latest.current.onRunAgain?.(options);
      },
      onSendQueued: (messageId: StoreId.Message) => {
        latest.current.onSendQueued?.(messageId);
      },
      onUndoSend: (messageId: StoreId.Message) => {
        latest.current.onUndoSend?.(messageId);
      },
    }));
  // Whether the transcript offers Branch at all, which a task's never does.
  const canBranch = actions.onBranch !== undefined;
  // Whether failed replies offer Change model, which needs a picker to open.
  const canChooseModel = actions.onChooseModel !== undefined;
  // Whether a reply that stopped short offers to run again from it.
  const canRunAgain = actions.onRunAgain !== undefined;
  // Whether a queued message offers Stop and send, which only a chat's own does.
  const canSendQueued = actions.onSendQueued !== undefined;
  // Whether a queued message offers Undo Send, which only a chat's box takes.
  const canUndoSend = actions.onUndoSend !== undefined;
  return useMemo(
    () => ({
      ...handlers,
      isAccountNoted: actions.isAccountNoted,
      isCutOffInBar: actions.isCutOffInBar,
      isRunning: actions.isRunning,
      waitingElsewhere: actions.waitingElsewhere,
      ...(canBranch && { onBranch }),
      ...(canChooseModel && { onChooseModel }),
      ...(!canRunAgain && { onRunAgain: undefined }),
      ...(canSendQueued && { onSendQueued }),
      ...(canUndoSend && { onUndoSend }),
    }),
    [
      actions.isAccountNoted,
      actions.isCutOffInBar,
      actions.isRunning,
      actions.waitingElsewhere,
      canBranch,
      canChooseModel,
      canRunAgain,
      canSendQueued,
      canUndoSend,
      handlers,
      onBranch,
      onChooseModel,
      onSendQueued,
      onUndoSend,
    ],
  );
}

type TurnVersions = ReadonlyMap<string, CardFileVersion>;

/**
 * The last values handed to each turn, by message or turn id. Compared with
 * radashi's `isEqual`, which holds any two Maps or Sets equal: a separator
 * holds none, and a turn's file map is compared entry by entry.
 */
interface KeptPerTurn {
  editSources: Map<StoreId.Message, readonly ComparedMessage[]>;
  imageCards: Map<StoreId.Message, ImageCard>;
  videoCards: Map<StoreId.Message, VideoCard>;
  revised: { current: ReadonlySet<string> };
  separators: Map<StoreId.Message, ChatSeparator>;
  versions: Map<StoreId.Message, TurnVersions>;
  videos: Map<StoreId.Message, TurnVideos>;
}

/**
 * `next`, with each value equal to the one `kept` has for its key swapped for
 * that one; `kept` becomes what is returned.
 */
function keepEqual<V>(
  kept: Map<StoreId.Message, V>,
  next: Map<StoreId.Message, V>,
): Map<StoreId.Message, V> {
  for (const [key, value] of next) {
    const was = kept.get(key);
    if (was !== undefined && isEqual(was, value)) {
      next.set(key, was);
    }
  }
  kept.clear();
  for (const [key, value] of next) {
    kept.set(key, value);
  }
  return next;
}

/**
 * The files each turn's replies draw other than as they are now, merged, by
 * turn; a turn whose files read as before keeps its map.
 */
function keptTurnVersions(
  kept: Map<StoreId.Message, TurnVersions>,
  versions: ReturnType<typeof cardFileVersions>,
  turns: readonly Turn[],
): Map<StoreId.Message, TurnVersions> {
  const byTurn = new Map<StoreId.Message, TurnVersions>();
  for (const turn of turns) {
    const found = turn.replies.flatMap((reply) => [
      ...(versions.get(reply.id) ?? []),
    ]);
    if (found.length === 0) {
      continue;
    }
    const next = new Map(found);
    const was = kept.get(turn.id);
    byTurn.set(
      turn.id,
      was !== undefined &&
        was.size === next.size &&
        [...next].every(([path, version]) => isEqual(was.get(path), version))
        ? was
        : next,
    );
  }
  kept.clear();
  for (const [key, value] of byTurn) {
    kept.set(key, value);
  }
  return byTurn;
}

const linkedTabsByReplies = new WeakMap<
  Turn["replies"],
  ReturnType<typeof linkedTabsOf>
>();

/** The pages of the tabs a turn's replies linked, the same object while they are. */
function turnLinkedTabs(turn: Turn): ReturnType<typeof linkedTabsOf> {
  if (!linkedTabsByReplies.has(turn.replies)) {
    linkedTabsByReplies.set(turn.replies, linkedTabsOf(turn.replies));
  }
  return linkedTabsByReplies.get(turn.replies);
}
