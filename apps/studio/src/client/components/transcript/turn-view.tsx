import { type ChatSeparator } from "@/client/lib/chat-separators";
import { workedLine } from "@/client/lib/worked-line";
import {
  type ActivityRow,
  type ChatId,
  type ComputerLine,
  FOLD_WAIT_MS,
  turnAsShown,
  type ImageCard,
  type VideoCard,
  isTurnFolded,
  type LateReply,
  type ReplyEnd,
  workCardOf,
  type SessionMessagePart,
  type StepPart,
  type StoreId,
  type Turn,
  type TurnOpener,
  taskBoxesOf,
  type TurnRow,
  type TurnVideos,
  type WrittenOn,
} from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from "motion/react";
import {
  type ComponentProps,
  memo,
  type ReactElement,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { AssistantMessage } from "../assistant-message";
import { AssistantMessagesFooter } from "../assistant-messages-footer";
import { ClipsDrawnContext } from "../clips-drawn-context";
import { SentFileChips } from "../sent-file-chips";
import { ChatLineIcon } from "../chat-line";
import { ChatMessageLine } from "./chat-message-line";
import { ChatTitleLink } from "./chat-title-link";
import { PickedFilesLine } from "./picked-files-line";
import { ChatSeparatorRow } from "../chat-separator";
import { ModelChangeNote } from "../model-change-note";
import { InstructionsChangesNote } from "../instructions-changes-note";
import { WarningMark } from "../warning-mark";
import { MessageError } from "../message-error";
import { RatingCard } from "../message-part/rating-card";
import { ScheduleStoppedLine } from "../schedule-stopped-line";
import { ToolOfferFeedback } from "../message-part/tool-offer-feedback";
import { UnmadeImageCard } from "../message-part/unmade-image-card";
import { UnmadeVideoCard } from "../message-part/unmade-video-card";
import { VideoOutcomeNote } from "../video-outcome-note";
import { ToolCallBody } from "../message-part/tool-call";
import { SentFolderChips } from "../sent-folder-chips";
import { TaskEventNote } from "../task-event-note";
import { useReleaseAutoScroll } from "../transcript-scroll-context";
import { MessageScrollerItem, ScrollPin } from "../ui/message-scroller";
import { ListAnswerChip } from "../list-answer-chip";
import { cardPressIn, MessagePressChip } from "../message-press-chip";
import {
  CopyMessageButton,
  EditMessageButton,
  MessageBubble,
  UserMessage,
  WaitingMessageButtons,
} from "../user-message";
import { cn, osConventions } from "@/client/lib/utils";
import { STACK_GAP } from "./message-stack";
import { EditMessageBox } from "./edit-message-box";
import { MessageEditingContext, versionsOf } from "./message-editing";
import { MessageVersions } from "./message-versions";
import { SentChips } from "../window/context-chip";
import {
  CardPresence,
  FOLD_TRANSITION,
  OpenedUnder,
  useCardOpens,
} from "./card-motion";
import {
  ActivityRowView,
  Badges,
  FoldedActivityView,
  FoldedWords,
  openedActivityEdges,
  RowLine,
} from "./activity-row";
import { BranchedFromLine } from "./branched-from-line";
import { DrawnRow, useDrawnRows } from "./drawn-row";
import { FoldsOpenedByFind } from "./folds-opened-by-find";
import { KeptOpenTurn, useKeptOpen } from "./kept-open";
import { NextStepRows, useHasNextSteps } from "./next-steps";
import {
  gapBetween,
  openedGapBetween,
  type RowEdges,
  rowGaps,
  type RowKind,
  TURN_GAP,
} from "./row-gaps";
import { RUNNING_LINE_ROOM } from "./running-line";
import { StoppedFiles, StoppedLine, useStoppedFiles } from "./stopped-line";
import { useStage } from "./stage/stage-context";
import { renderDataPart } from "./note-part";
import { PageTakeoverNote } from "./page-takeover-note";
import { WorkCardView } from "./work-card";
import { TranscriptActionsContext } from "./transcript-actions";
import { TaskBoxView } from "./task-box";
import { TaskCardRow } from "./task-card";
import { usePassed } from "./time";
import { useWorkingFloor } from "./use-working-floor";
import { LandedClips, VideoSpaces } from "./video-space";

/** How long the agent may sit between things before the transcript says it is thinking. */
const THINKING_AFTER_MS = 1000;

/**
 * A row that opens into place when it comes after the turn is on screen, so
 * what is under it (the live card above all) slides down rather than jumping
 * a row, and closes as the fold takes it, told by `AnimatePresence`'s
 * `custom`. A row leaving for any other reason just goes, or what is under it
 * would slide up for no reason the reader can see.
 *
 * The gap over it is inside it, so it opens and closes with the row, and its
 * words open where they will stay. As the fold takes the rows over the pinned
 * one, that row's gap changes to the one under the Worked row on the same
 * curve; what is pinned is its words, below the gap.
 *
 * Thinking has nothing under it to slide, so it fades in where it stands, and
 * it goes in the frame something else comes, or what came would show a line
 * too low.
 */
function FoldingRow({
  children,
  expected,
  gap,
  id,
  isPinned = false,
  isThinking = false,
  mayBeBox,
  onDraws,
  opens,
}: {
  children: ReactNode;
  /** Kept still on screen while rows above it fold (`usePinnedRow`). */
  isPinned?: boolean;
  /** It says Thinking, and no call has named it yet (`useWorkingLine`). */
  isThinking?: boolean;
  /** Whether it opens from nothing when it comes, read when it mounts. */
  opens: boolean;
} & Pick<
  ComponentProps<typeof DrawnRow>,
  "expected" | "gap" | "id" | "mayBeBox" | "onDraws"
>) {
  const isReduced = useReducedMotion();
  const transition = isReduced ? { duration: 0 } : FOLD_TRANSITION;
  const ref = useRef<HTMLDivElement>(null);
  const isPresent = useIsPresent();
  return (
    <motion.div
      animate="open"
      className={cn(
        "flex min-w-0 flex-col",
        isThinking && !isPresent && "hidden",
      )}
      exit="leaving"
      initial={isThinking ? "unseen" : opens ? "closed" : false}
      variants={{
        unseen: { opacity: 0 },
        closed: { height: 0, opacity: 0, overflow: "hidden" },
        open: {
          height: "auto",
          opacity: 1,
          transition,
          transitionEnd: { overflow: "visible" },
        },
        leaving: (isFolding: boolean) =>
          isFolding
            ? { height: 0, opacity: 0, overflow: "hidden", transition }
            : { opacity: 0, transition: { duration: 0 } },
      }}
    >
      <DrawnRow
        data-transcript-row={id}
        expected={expected}
        gap={gap}
        id={id}
        mayBeBox={mayBeBox}
        onDraws={onDraws}
        ref={ref}
        style={
          isPinned && !isReduced
            ? {
                transition: `margin-top ${(FOLD_TRANSITION.duration * 1000).toString()}ms cubic-bezier(${FOLD_TRANSITION.ease.join(", ")})`,
              }
            : undefined
        }
      >
        {children}
      </DrawnRow>
      <ScrollPin hold={isPinned} target={ref} />
    </motion.div>
  );
}

/** What a kind of row is at its edges, as far as the row itself says. */
function edgesOf(row: TurnRow): Exclude<RowEdges, "nothing"> {
  const kind = kindOfRow(row);
  return { bottom: kind, top: kind };
}

function kindOfRow(row: TurnRow): RowKind {
  switch (row.kind) {
    case "activity":
    case "ask":
    case "chat-message":
    case "error":
    case "video-spaces": {
      return "line";
    }
    case "note": {
      const { part } = row;
      return part.type === "data-scheduledRun"
        ? part.data.nudge === undefined
          ? "message"
          : "divider"
        : part.type === "data-modelChange"
          ? "divider"
          : part.type === "data-fileChanges"
            ? "box"
            : "line";
    }
    case "task":
    case "videos": {
      return "box";
    }
    case "text": {
      return "words";
    }
  }
}

/** Whether a row is a line or a box by what it comes to (`DrawnRow`). */
const mayBeBox = (row: TurnRow): boolean =>
  row.kind === "ask" ||
  row.kind === "error" ||
  row.kind === "note" ||
  row.kind === "video-spaces";

/** What a turn starts on, for the gap over it when it carries on the turn above. */
export function firstKindOf(turn: Turn): RowKind {
  const [first] = turn.rows;
  return first ? kindOfRow(first) : "line";
}

/**
 * One turn: what the person sent, anchored where reading starts, then the work
 * and the reply. Each turn keeps its object until something in it moves, so a
 * token landing in the last reply redraws only the last turn.
 */
export const TurnView = memo(function TurnView({
  carriesOn,
  chatId,
  hasCard,
  imageCard,
  videoCard,
  isCardAway,
  isAboveRunningLine,
  isFaded,
  followedBy,
  isLast,
  isStacked,
  isStackedOver,
  movedTo,
  replyEnd,
  separator,
  sessionId,
  turn: whole,
  videos,
}: {
  /**
   * It continues the turn above it as one reply, so it sits as close as that
   * turn's rows: right against it, since the turn above ends with the gap.
   */
  carriesOn: boolean;
  chatId: ChatId;
  /** Its card is the one up in the transcript (`workCardTurnOf`). */
  hasCard: boolean;
  /** That card is out of sight (`useIsCardAway`). */
  isCardAway: boolean;
  /**
   * What stands right against its end as if it were its next row: a turn that
   * carries on from it, or a line at the chat's end. It ends with the gap to it.
   */
  followedBy: RowKind | undefined;
  /** The line at the chat's end is drawn under it (`RunningLine`). */
  isAboveRunningLine: boolean;
  /** It would go if the message being edited were sent: all of it, or only its work under that message. */
  isFaded: "all" | "work" | undefined;
  /** The session's card for an image it could not make, when that is under this turn (`imageCardOf`). */
  imageCard: ImageCard | undefined;
  /** The session's card for a video nothing connected could make, when that is under this turn (`videoCardOf`). */
  videoCard: VideoCard | undefined;
  isLast: boolean;
  /** Its message stands right under the one before (`stackedTurns`). */
  isStacked: boolean;
  /** The next turn's message stands right under its own. */
  isStackedOver: boolean;
  /** The computer that answered it, where another answered the turn before (`computerMoves`). */
  movedTo: WrittenOn | undefined;
  /** Its footer and card, when it is the last turn of its reply (`repliesOf`). */
  replyEnd: ReplyEnd | undefined;
  separator: ChatSeparator | undefined;
  sessionId: StoreId.Session;
  turn: Turn;
  /** Where the videos it asked for and was handed stand (`turnVideosOf`). */
  videos: TurnVideos | undefined;
}) {
  const isFolded = useIsFolded(whole);
  const turn = turnAsShown(whole, isFolded);
  const heldFrom = useHeldFrom(turn, isFolded);
  // Held until the turn's end is drawn as well, its last words and footer, so
  // the room it gives up closes onto the height it ends at.
  const floorRef = useWorkingFloor(
    turn.phase === "working" || heldFrom !== Number.POSITIVE_INFINITY,
    isCardAway,
    isAboveRunningLine ? RUNNING_LINE_ROOM : 0,
  );
  // The last turn is where a reply streams and following the end reads, and
  // the card's is where the live work shows.
  const keepDrawn = isLast || hasCard;
  const sent = turn.opener?.message;
  const instructionsChanges =
    sent?.role === "user" ? sent.instructionsChanges : undefined;
  return (
    <KeptOpenTurn value={turn.id}>
      {turn.opener && (
        <MessageScrollerItem
          className={cn(
            // The arrow keys draw their own ring (`message-keys.tsx`).
            "flex flex-col gap-1 outline-none first:mt-0",
            OVER_MESSAGE,
            isFaded === "all" && "opacity-40",
          )}
          data-message-stop="message"
          data-transcript-row={`message:${turn.id}`}
          keepDrawn={keepDrawn}
          messageId={turn.opener.message.id}
          scrollAnchor
          style={isStacked ? { marginTop: STACK_GAP - TURN_GAP } : undefined}
          turnId={turn.id}
        >
          {separator && <ChatSeparatorRow separator={separator} />}
          {movedTo && (
            <div className="pb-3">
              <ComputerRule>{computerIn(movedTo)}</ComputerRule>
            </div>
          )}
          <OpenerView
            chatId={chatId}
            isOverMessage={isStackedOver || turn.alsoSent !== undefined}
            isQueued={turn.queued}
            isWaiting={turn.queued || turn.inherited === true}
            opener={turn.opener}
          />
          {/* Sent with it as one turn, so neither can be edited alone. */}
          {turn.alsoSent?.map((opener, index, all) => (
            <OpenerView
              chatId={chatId}
              isOverMessage={isStackedOver || index < all.length - 1}
              isQueued={false}
              isWaiting
              key={opener.message.id}
              opener={opener}
            />
          ))}
          {/* One label under the last of the messages that wait for the
            agent's next step. */}
          {turn.queued && isLast && (
            <p
              className="pr-1 text-right text-xs text-muted-foreground select-none"
              data-message-label=""
            >
              {/* copy: jeremy */}
              Queued
            </p>
          )}
          {instructionsChanges && (
            <div
              style={{
                marginTop:
                  gapBetween(
                    turn.queued && isLast ? "line" : "message",
                    "box",
                  ) - OPENER_GAP,
              }}
            >
              <InstructionsChangesNote changes={instructionsChanges} />
            </div>
          )}
        </MessageScrollerItem>
      )}
      <MessageScrollerItem
        className={cn(
          // Relative, for the live card pinned where it stood as it goes (`usePinnedWhileGoing`).
          // One that draws nothing takes back the gap it stands under.
          "group/assistant-turn relative flex flex-col outline-none has-[>[data-draws-nothing]]:-mt-6",
          !turn.opener &&
            !carriesOn &&
            firstKindOf(turn) === "message" &&
            cn("first:mt-0", OVER_MESSAGE),
          isFaded && "opacity-40",
        )}
        // A turn with no message of its own that runs on from the one above
        // is one reply with it, so one stop (`message-keys.tsx`).
        data-message-stop={carriesOn && !turn.opener ? "continues" : "reply"}
        keepDrawn={keepDrawn}
        ref={floorRef}
        // A message still waiting has nothing under it, so the next one
        // follows it as it would anything else.
        style={carriesOn || turn.queued ? { marginTop: -TURN_GAP } : undefined}
        turnId={turn.id}
        {...(turn.opener ? {} : { messageId: turn.id })}
      >
        <ClipsDrawnContext value={clipsIn(turn)}>
          <TurnBody
            chatId={chatId}
            followedBy={followedBy}
            hasCard={hasCard}
            heldFrom={heldFrom}
            imageCard={imageCard}
            videoCard={videoCard}
            isCardAway={isCardAway}
            isFolded={isFolded}
            isLast={isLast}
            replyEnd={replyEnd}
            sessionId={sessionId}
            turn={turn}
            videos={videos}
          />
        </ClipsDrawnContext>
      </MessageScrollerItem>
    </KeptOpenTurn>
  );
});

/**
 * What a message adds to the column's own gap over it, none where it is the
 * first thing in the chat: `gapBetween(…, "message") - TURN_GAP`.
 */
const OVER_MESSAGE = "mt-3";

/** The space between what a message is drawn from, its row's `gap-1`: as between the messages of a stack. */
const OPENER_GAP = STACK_GAP;

/** The line over the work one of two computers did on a message moved between them. */
function ComputerLineRow({ line }: { line: ComputerLine }) {
  return (
    <ComputerRule>
      {line.kind === "stoppedOn"
        ? `Stopped on ${line.computer}`
        : line.computer}
    </ComputerRule>
  );
}

/** A computer as a line in the chat names it: this one as its system calls it. */
function computerIn(on: WrittenOn): string {
  return on.here ? osConventions().computer : on.name;
}

/** A line across the chat where the work under it is a computer's. */
function ComputerRule({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground select-none">
      <span className="h-px flex-1 bg-border" />
      <span className="truncate">{children}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * A whole reply another computer gave to a message this chat has the reply
 * to already: one line under that one, which opens onto what it wrote.
 */
function LateReplyRow({
  chatId,
  late: { on, turn },
  sessionId,
}: {
  chatId: ChatId;
  late: LateReply;
  sessionId: StoreId.Session;
}) {
  const [isOpen = false, setIsOpen] = useKeptOpen(`late:${turn.id}`);
  const releaseAutoScroll = useReleaseAutoScroll();
  const isFolded = useIsFolded(turn);
  return (
    <div className="flex flex-col">
      <button
        aria-expanded={isOpen}
        className="flex h-7 max-w-full min-w-0 items-center gap-2 self-start text-sm text-muted-foreground select-none hover:text-foreground"
        onClick={() => {
          releaseAutoScroll();
          setIsOpen(!isOpen);
        }}
        type="button"
      >
        <ChatLineIcon>
          <DesktopIcon />
        </ChatLineIcon>
        <span className="truncate">
          {on ? computerIn(on) : "Another computer"} also replied
        </span>
        <CaretRightIcon
          className={cn(
            "size-3 shrink-0 transition duration-150",
            isOpen && "rotate-90",
          )}
        />
      </button>
      {isOpen && (
        <div className="flex flex-col pt-1.5 pb-2 pl-6">
          <KeptOpenTurn value={turn.id}>
            <TurnBody
              chatId={chatId}
              followedBy={undefined}
              hasCard={false}
              heldFrom={Number.POSITIVE_INFINITY}
              imageCard={undefined}
              isCardAway={false}
              isFolded={isFolded}
              isLast={false}
              replyEnd={undefined}
              sessionId={sessionId}
              turn={turn}
              videoCard={undefined}
              videos={undefined}
            />
          </KeptOpenTurn>
        </div>
      )}
    </div>
  );
}

/** The clips a turn's notes brought, which a space or the turn itself draws. */
function clipsIn(turn: Turn): string[] {
  return (turn.videoOutcomes ?? []).flatMap(({ path, status }) =>
    status === "made" ? [path] : [],
  );
}

function OpenerView({
  chatId,
  isOverMessage,
  isQueued,
  isWaiting,
  opener,
}: {
  chatId: ChatId;
  /** Another message of its stack stands right under it. */
  isOverMessage: boolean;
  /** It waits for the agent to read it (`Turn.queued`), so Undo Send takes it back. */
  isQueued: boolean;
  /** The agent has not read it, or it is another session's, so it can't be edited. */
  isWaiting: boolean;
  opener: TurnOpener;
}) {
  const { chips, files, folders, fromChat, notes, picked, text } = opener;
  const editing = use(MessageEditingContext);
  const { onSendQueued, onUndoSend, waitingElsewhere } = use(
    TranscriptActionsContext,
  );
  const { message } = opener;
  if (editing?.editing === message.id) {
    return <EditMessageBox chatId={chatId} editing={editing} opener={opener} />;
  }
  // Files chosen on a card answer it, in the agent's column where the card
  // was, rather than standing as words of the person's.
  if (picked && files.length > 0) {
    return (
      <div className="flex flex-col gap-1">
        <PickedFilesLine chatId={chatId} files={files} picked={picked} />
        {notes.map((part) => (
          <NoteRow chatId={chatId} key={part.metadata.id} part={part} />
        ))}
      </div>
    );
  }
  const versions =
    editing &&
    message.role === "user" &&
    versionsOf(
      { earlier: message.metadata.earlierVersions ?? [], id: message.id },
      editing.shown,
    );
  const canEdit =
    editing &&
    !editing.isSending &&
    !editing.shown &&
    !isWaiting &&
    !fromChat &&
    // The app's words, which an edit would have to say are the person's.
    !message.parts.some((part) => part.type === "data-openedByApp");
  const sendNow =
    isQueued && onSendQueued !== undefined && !fromChat
      ? () => {
          onSendQueued(message.id);
        }
      : undefined;
  // Only a message sent from a draft has one to give back.
  const undoSend =
    (isQueued || waitingElsewhere === message.id) &&
    onUndoSend !== undefined &&
    message.role === "user" &&
    message.metadata.fromDraft !== undefined
      ? () => {
          onUndoSend(message.id);
        }
      : undefined;
  const editThis = canEdit
    ? () => {
        editing.onEdit(message.id);
      }
    : undefined;
  const cardPress = cardPressIn(message);
  const listAnswer = message.parts.find(
    (part) => part.type === "data-listAnswer",
  )?.data;
  if (cardPress) {
    return (
      <div className="flex flex-col gap-1">
        <MessagePressChip
          buttons={sendNow && <WaitingMessageButtons onSendNow={sendNow} />}
          isQueued={isQueued}
          press={message.id}
          pressed={cardPress}
        />
        {notes.map((part) => (
          <NoteRow chatId={chatId} key={part.metadata.id} part={part} />
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {/* What went with the message, one row of the composer's own chips. */}
      {chips.length + folders.length + files.length > 0 && (
        <div
          className="group/sent-row flex w-full flex-wrap items-center justify-end gap-1.5 select-none"
          data-slot="sent-with-message"
        >
          {/* Beside the words where there are any. */}
          {(undoSend || sendNow) && !text && (
            <div className="flex shrink-0 items-center opacity-0 group-hover/sent-row:opacity-100 focus-within:opacity-100">
              <WaitingMessageButtons
                onSendNow={sendNow}
                onUndoSend={undoSend}
              />
            </div>
          )}
          <SentChips chatId={chatId} chips={chips} />
          <SentFolderChips folders={folders} />
          <SentFileChips chatId={chatId} files={files} />
        </div>
      )}
      {fromChat && <FromChatBubble fromChat={fromChat} isQueued={isQueued} />}
      {text &&
        (listAnswer ? (
          <ListAnswerChip
            answer={listAnswer}
            buttons={
              <>
                {editThis && <EditMessageButton onEdit={editThis} />}
                <WaitingMessageButtons onSendNow={sendNow} />
                {!isQueued && <CopyMessageButton text={text.text} />}
              </>
            }
            isQueued={isQueued}
            text={text.text}
          />
        ) : (
          <UserMessage
            isOverMessage={isOverMessage}
            isQueued={isQueued}
            onEdit={editThis}
            onSendNow={sendNow}
            onUndoSend={undoSend}
            part={text}
          />
        ))}
      {versions && (
        <MessageVersions
          at={versions.at}
          onShow={(version) => {
            editing.onShowVersion(versions.versions, version);
          }}
          versions={versions.versions}
        />
      )}
      {notes.map((part) => (
        <NoteRow chatId={chatId} key={part.metadata.id} part={part} />
      ))}
    </div>
  );
}

/** What a chat told a task or another chat: its words, not the person's, so gray and labeled. */
function FromChatBubble({
  fromChat,
  isQueued,
}: {
  fromChat: NonNullable<TurnOpener["fromChat"]>;
  isQueued: boolean;
}) {
  const { from } = fromChat;
  if (from) {
    return (
      <div className="group flex w-full flex-col items-end gap-1">
        <span className="max-w-full truncate pr-1 text-xs text-muted-foreground select-none">
          From <ChatTitleLink chat={from.chat} title={from.title} />
        </span>
        <MessageBubble isQueued={isQueued} text={fromChat.text} tone="chat" />
      </div>
    );
  }
  return (
    <div className="group flex w-full flex-col items-end gap-1">
      <span className="pr-1 text-xs text-muted-foreground select-none">
        {/* copy: neil */}
        {fromChat.kind === "assignment"
          ? "Assignment from the chat"
          : "From the chat"}
      </span>
      <MessageBubble text={fromChat.text} tone="chat" />
    </div>
  );
}

/**
 * What stands under a finished reply: its footer, and under the chat's last
 * reply the next messages the chat suggests, which keep the footer drawn
 * since their arrows line up under its copy button.
 */
function ReplyFoot({
  chatId,
  errors,
  isLast,
  messages,
  onBranch,
}: Pick<
  ComponentProps<typeof AssistantMessagesFooter>,
  "chatId" | "errors" | "messages" | "onBranch"
> & {
  isLast: boolean;
}) {
  const hasNextSteps = useHasNextSteps(isLast);
  return (
    <div className="flex flex-col gap-2">
      <AssistantMessagesFooter
        alwaysVisible={hasNextSteps}
        {...(chatId === undefined ? {} : { chatId })}
        errors={errors}
        messages={messages}
        onBranch={onBranch}
      />
      {hasNextSteps && <NextStepRows />}
    </div>
  );
}

/** A part that is the person's Stop Scheduling, kept in the chat. */
function personStopOf(part: SessionMessagePart.DataPart) {
  return part.type === "data-chatChanges" && part.data.by === "person"
    ? { ...part, data: part.data }
    : undefined;
}

function TurnBody({
  chatId,
  followedBy,
  hasCard,
  heldFrom,
  imageCard,
  videoCard,
  isCardAway,
  isFolded,
  isLast,
  replyEnd,
  sessionId,
  turn,
  videos,
}: {
  chatId: ChatId;
  followedBy: RowKind | undefined;
  hasCard: boolean;
  /** Where its rows stop for now (`useHeldFrom`). */
  heldFrom: number;
  imageCard: ImageCard | undefined;
  videoCard: VideoCard | undefined;
  isCardAway: boolean;
  isFolded: boolean;
  isLast: boolean;
  replyEnd: ReplyEnd | undefined;
  sessionId: StoreId.Session;
  turn: Turn;
  videos: TurnVideos | undefined;
}) {
  const [isOpened = false, setIsOpened] = useKeptOpen("worked");
  const isOpenedForFind = use(FoldsOpenedByFind).has(turn.id);
  const releaseAutoScroll = useReleaseAutoScroll();
  const { onBranch } = use(TranscriptActionsContext);
  // A branch carries the conversation through the reply's last message.
  const branchesAt = turn.inherited ? undefined : replyEnd?.replies.at(-1)?.id;
  // The card sits under the work it shows, whose working line it goes with,
  // and only while that work is the last thing in the turn: words after it
  // end it (`workCardOf`). While the next activity is held back, the card
  // stays under the last one showing, and moves down as the next opens; held
  // behind words still coming out, it waits to open with its own row.
  const isHolding = heldFrom !== Number.POSITIVE_INFINITY;
  // The person's Stop Scheduling stands under the reply's footer.
  const stops = turn.rows.flatMap((row) => {
    const stop = row.kind === "note" ? personStopOf(row.part) : undefined;
    return stop ? [stop] : [];
  });
  const shown = turn.rows
    .slice(0, heldFrom)
    .filter((row) => row.kind !== "note" || !personStopOf(row.part));
  const boxes = taskBoxesOf(shown);
  const cardAt = shown.findLastIndex((row) => row.kind === "activity");
  const isUnderWords = shown
    .slice(cardAt + 1)
    .some((row) => row.kind === "text");
  const hasStopped = turn.phase !== "working" && !isHolding;
  const savedFiles = useStoppedFiles(turn);
  const stoppedFiles = isLast && hasStopped ? savedFiles : [];
  const workCard =
    isFolded || !hasCard || isUnderWords ? undefined : workCardOf(turn);
  // The files a stopped turn saved have cards of their own under it.
  const card =
    workCard?.kind === "files" && stoppedFiles.length > 0
      ? undefined
      : workCard;
  const cardOpens = useCardOpens(card !== undefined && !isCardAway);
  const { onFoldClosed, pinnedRow } = usePinnedRow(turn, isFolded);
  const { drawn, onDraws } = useDrawnRows();
  const { keyOf, thinking } = useWorkingLine(turn, isHolding);
  // Everything the turn draws, in order: the rows that open and fold, then
  // what stands under them.
  const folding: TurnPiece[] = shown.flatMap((row, index) => {
    const pieces: TurnPiece[] = [];
    if (isFolded && row.id === turn.foldLineAt) {
      pieces.push({
        draw: (gap) => (
          <WorkedRow
            chatId={chatId}
            gap={gap}
            isOpened={isOpened || isOpenedForFind}
            key="worked"
            onToggle={() => {
              releaseAutoScroll();
              setIsOpened(!isOpened);
            }}
            turn={turn}
          />
        ),
        expected: { bottom: "worked", top: "line" },
        id: "worked",
      });
    }
    if (isFolded && turn.foldedRowIds.has(row.id)) {
      return pieces;
    }
    const box = boxes.find((each) => each.rowIds.has(row.id));
    if (box && box.id !== row.id) {
      return pieces;
    }
    const live =
      turn.live?.kind === "activity" && turn.live.activityId === row.id
        ? turn.live
        : undefined;
    const expected = edgesOf(row);
    pieces.push({
      draw: (gap) => (
        // Words open in place as they come out, so only the other rows open.
        <FoldingRow
          expected={expected}
          gap={gap}
          id={row.id}
          isPinned={row.id === pinnedRow}
          key={keyOf(row.id)}
          mayBeBox={mayBeBox(row)}
          onDraws={onDraws}
          opens={row.kind !== "text"}
        >
          {box ? (
            <TaskBoxView box={box} />
          ) : (
            <RowView
              chatId={chatId}
              isLast={isLast}
              isLive={live !== undefined}
              isNewest={isLast && index === turn.rows.length - 1}
              isSummarizing={live?.summarizing === true}
              row={row}
              since={live?.since}
              thought={live?.thought}
              videos={videos}
            />
          )}
        </FoldingRow>
      ),
      expected,
      id: row.id,
      under: index === cardAt &&
        card && (
          // One key among the rows, so going from under one activity to under
          // the next keeps it mounted, with its picture and its sweep going,
          // and moves it there in the frame the new activity arrives. It goes
          // at once as words end it, so they never start below it. Its gaps are
          // its own on both sides, so its coming and going changes no row's.
          <CardPresence
            className="pb-2 pl-6"
            isAway={isCardAway}
            key="work-card"
            opens={cardOpens}
          >
            <WorkCardView
              card={card}
              isCurrent={turn.phase === "working"}
              sessionId={sessionId}
            />
          </CardPresence>
        ),
    });
    return pieces;
  });
  if (thinking) {
    const { key, live } = thinking;
    const expected = { bottom: "line", top: "line" } as const;
    folding.push({
      draw: (gap) => (
        <FoldingRow
          expected={expected}
          gap={gap}
          id={key}
          isThinking
          key={key}
          onDraws={onDraws}
          opens={false}
        >
          <RowView
            chatId={chatId}
            isLast={isLast}
            isLive
            isSummarizing={live.summarizing === true}
            row={{
              apps: [],
              files: [],
              id: key,
              imageModels: [],
              kind: "activity",
              said: [],
              sites: [],
              startedAt: live.since,
              steps: [],
            }}
            since={live.since}
            thought={live.thought}
          />
        </FoldingRow>
      ),
      expected,
      id: key,
    });
  }
  /** A piece that comes and goes at once, however it does that itself. */
  const still = (
    id: string,
    kind: RowKind,
    children: ReactNode,
  ): TurnPiece[] => {
    const expected = { bottom: kind, top: kind };
    return children
      ? [
          {
            draw: (gap) => (
              <DrawnRow
                expected={expected}
                gap={gap}
                id={id}
                key={id}
                onDraws={onDraws}
              >
                {children}
              </DrawnRow>
            ),
            expected,
            id,
          },
        ]
      : [];
  };
  const over = still(
    "computer-line",
    "divider",
    turn.computerLine && <ComputerLineRow line={turn.computerLine} />,
  );
  const under = [
    ...still("stopped", "line", isLast && hasStopped && <StoppedLine />),
    ...still(
      "stopped-files",
      "box",
      stoppedFiles.length > 0 && (
        <StoppedFiles chatId={chatId} paths={stoppedFiles} turnId={turn.id} />
      ),
    ),
    // Over the footer, so it stays where it is when the image it was for
    // goes on in a turn below.
    ...still(
      "image-card",
      "box",
      imageCard && hasStopped && (
        <UnmadeImageCard
          chatId={chatId}
          isLast={isLast}
          isMadeSince={imageCard.isMadeSince}
          part={imageCard.part}
        />
      ),
    ),
    ...still(
      "video-card",
      "box",
      videoCard && hasStopped && (
        <UnmadeVideoCard chatId={chatId} part={videoCard.part} />
      ),
    ),
    ...still(
      "foot",
      "foot",
      replyEnd?.hasFooter && !isHolding && (
        <ReplyFoot
          chatId={chatId}
          errors={replyEnd.errors}
          isLast={isLast}
          messages={replyEnd.replies}
          onBranch={
            onBranch && branchesAt !== undefined
              ? () => onBranch(branchesAt)
              : undefined
          }
        />
      ),
    ),
    ...(turn.lateReplies ?? []).flatMap((late) =>
      still(
        `late:${late.turn.id}`,
        "line",
        <LateReplyRow chatId={chatId} late={late} sessionId={sessionId} />,
      ),
    ),
    ...stops.flatMap((part) =>
      still(
        part.metadata.id,
        "line",
        !isHolding && (
          <ScheduleStoppedLine
            card={{
              chatId,
              messageId: part.metadata.messageId,
              partId: part.metadata.id,
              sessionId: part.metadata.sessionId,
            }}
            chatId={chatId}
            data={part.data}
            isLast={isLast}
          />
        ),
      ),
    ),
    ...(replyEnd?.askedOffers ?? []).flatMap((part) =>
      still(
        part.toolCallId,
        part.output.offered && part.output.outcome === "sent" ? "line" : "box",
        !isHolding && <ToolOfferFeedback chatId={chatId} part={part} />,
      ),
    ),
    ...still(
      "rating-card",
      replyEnd?.ratingCard?.data.outcome === "sent" ? "line" : "box",
      replyEnd?.ratingCard && !isHolding && (
        <RatingCard chatId={chatId} part={replyEnd.ratingCard} />
      ),
    ),
    ...still(
      "branched-from",
      "divider",
      turn.branchedFrom && <BranchedFromLine part={turn.branchedFrom} />,
    ),
  ];
  const pieces = [...over, ...folding, ...under];
  const { gaps, last } = rowGaps(
    pieces.map(({ expected, id }) => ({
      edges: drawn.get(id) ?? expected,
      expected,
    })),
    gapBetween,
  );
  const drawAll = (some: TurnPiece[], from: number) =>
    some.flatMap(({ draw, under: below }, index) => [
      draw(gaps[from + index] ?? 0),
      ...(below ? [below] : []),
    ]);
  return (
    <>
      {drawAll(over, 0)}
      <AnimatePresence
        custom={isFolded}
        initial={false}
        onExitComplete={onFoldClosed}
      >
        {drawAll(folding, over.length)}
      </AnimatePresence>
      {drawAll(under, over.length + folding.length)}
      {followedBy !== undefined && (last !== undefined || turn.queued) && (
        <div
          aria-hidden
          style={{ height: gapBetween(last ?? "message", followedBy) }}
        />
      )}
      {/* Under a message with something following, the message's own gap is
          the one to it. */}
      {last === undefined && !(turn.opener && followedBy !== undefined) && (
        <span data-draws-nothing hidden />
      )}
    </>
  );
}

/** One thing a turn draws. */
interface TurnPiece {
  /** Draws it, keyed, with the gap over it. */
  draw: (gap: number) => ReactElement;
  /** What it is at its edges, unless the page says otherwise (`DrawnRow`). */
  expected: Exclude<RowEdges, "nothing">;
  id: string;
  /** What goes under it with no gap of the rows' own. */
  under?: ReactElement | false | undefined;
}

/**
 * The line saying what the agent is at, which lasts from Thinking through the
 * calls that follow: the first call's row takes the key Thinking had, so it is
 * the same element with a name on it. `keyOf` is every row's key, and
 * `thinking` is there while the line says Thinking.
 *
 * Thinking waits a moment before it shows, since the gaps between most of what
 * an agent does are too short to read, and then stays until what follows it. A
 * summary of the conversation being written is named at once, since it takes
 * seconds.
 */
function useWorkingLine(turn: Turn, isHolding: boolean) {
  const live = turn.live?.kind === "thinking" ? turn.live : undefined;
  const activityId =
    turn.live?.kind === "activity" ? turn.live.activityId : undefined;
  const isDue =
    usePassed(live && live.since.getTime() + THINKING_AFTER_MS) ||
    live?.summarizing === true;
  const [line, setLine] = useState<{
    /** The keys of the rows that began as Thinking, by row. */
    began: ReadonlyMap<string, string>;
    count: number;
    isShown: boolean;
  }>({ began: new Map(), count: 0, isShown: false });
  const key = `thinking:${turn.id}:${line.count.toString()}`;
  const isShown = live !== undefined && !isHolding && (isDue || line.isShown);
  if (isShown !== line.isShown) {
    setLine(
      isShown
        ? { ...line, isShown }
        : {
            began: activityId
              ? new Map(line.began).set(activityId, key)
              : line.began,
            count: line.count + 1,
            isShown,
          },
    );
  }
  return {
    keyOf: (rowId: string) => line.began.get(rowId) ?? rowId,
    thinking: isShown ? { key, live } : undefined,
  };
}

/**
 * Where the turn's rows stop for now, so nothing on screen moves because
 * something above it is still changing: after the first reply whose words are
 * still coming out, so a step, a card or Thinking never shows under words
 * still being written; and after a step that has just finished, while its
 * working line folds away, so what comes next opens below it once it is still
 * rather than sliding up behind it. The rest show once their row is done,
 * which the stage keeps a fraction of a second behind the stream. Any turn may
 * still be writing: a message sent mid-turn or a wake turn makes another turn
 * the last while the one before finishes its words.
 *
 * Replies held back are pointed at their text as it grows, waiting, so their
 * words start coming out when they show rather than appearing at once. Once
 * the turn folds, what the Worked row stands for is never drawn, so it holds
 * nothing back: a reply waiting there would wait for good.
 */
function useHeldFrom(turn: Turn, isFolded: boolean): number {
  // Reads the stage's clock and points reveals while rendering, which a
  // memoized render would skip or answer from an earlier time.
  "use no memo";
  const stage = useStage();
  const isReduced = useReducedMotion();
  const { rows } = turn;
  const liveId =
    turn.live?.kind === "activity" ? turn.live.activityId : undefined;
  const settleKey = `settle:${turn.id}`;
  const foldMs = isReduced === true ? 0 : FOLD_TRANSITION.duration * 1000;
  // The step that last stopped working while it was the last row, and when on
  // the stage's clock: its working line is folding away until `foldMs` later.
  const [settle, setSettle] = useState<{
    after: number;
    count: number;
    ended?: { at: number; index: number };
    liveId?: string;
  }>({ after: -1, count: rows.length, liveId });
  // What this render reads: a change made here is read at once, since the
  // render carries on with the old state and a stale one holds the wrong rows.
  let current = settle;
  if (settle.liveId !== liveId || settle.count !== rows.length) {
    let { ended } = settle;
    if (settle.liveId !== undefined && settle.liveId !== liveId) {
      const index = rows.findIndex((row) => row.id === settle.liveId);
      ended =
        index !== -1 && index === settle.count - 1
          ? { at: stage.now(), index }
          : undefined;
    }
    // A task's card closes its live work once something comes after it.
    if (rows.length > settle.count && rows[settle.count - 1]?.kind === "task") {
      ended = { at: stage.now(), index: settle.count - 1 };
    }
    let { after } = settle;
    // Something new under a step still folding its line waits until it is
    // still, so it opens below it rather than sliding up behind it.
    if (ended && rows.length > ended.index + 1) {
      const left = ended.at + foldMs - stage.now();
      if (left > 0) {
        stage.hold(settleKey, left);
        after = ended.index;
      }
      ended = undefined;
    }
    current = { after, count: rows.length, ended, liveId };
    setSettle(current);
  }
  const texts = rows.flatMap((row, index) =>
    row.kind === "text" && !(isFolded && turn.foldedRowIds.has(row.id))
      ? [
          {
            id: row.part.metadata.id,
            index,
            isStreaming: row.part.state === "streaming",
            text: row.part.text,
          },
        ]
      : [],
  );
  const ids = [settleKey, ...texts.map((text) => text.id)].join(" ");
  const subscribe = useCallback(
    (listener: () => void) => {
      const leaves = ids
        .split(" ")
        .map((id) => stage.subscribeReveal(id, listener));
      return () => {
        for (const leave of leaves) {
          leave();
        }
      };
    },
    [ids, stage],
  );
  const heldFrom = useSyncExternalStore(subscribe, () => {
    const settling =
      !isFolded && current.after !== -1 && stage.isHeld(settleKey)
        ? current.after + 1
        : Number.POSITIVE_INFINITY;
    for (const text of texts) {
      if (text.index >= settling) {
        break;
      }
      // A reply the stage has not seen came whole, and shows whole.
      const cut = stage.cutOf(text.id);
      if (cut !== undefined && cut < text.text.length) {
        return text.index + 1;
      }
    }
    return settling;
  });
  for (const text of texts) {
    if (text.index >= heldFrom) {
      stage.setTarget(text.id, text.text, text.isStreaming, true);
    }
  }
  return heldFrom;
}

/**
 * The row the scroller keeps still on screen while the turn folds: the answer,
 * the first row after the work the fold takes. It is held from the turn's end
 * until the fold has closed, so what folds above it scrolls away rather than
 * pulling it up from where it is being read. None for a turn first drawn
 * already folded, which never folds in front of the reader.
 *
 * The fold has closed once its rows are gone from the page, which
 * `onFoldClosed`, given to the rows' `AnimatePresence` as `onExitComplete`,
 * hears. The row is let go a frame later, once the scroller has measured the
 * rows' removal with the row still held; let go in the same frame, the
 * removal would pull it up by their height.
 */
function usePinnedRow(
  turn: Turn,
  isFolded: boolean,
): { onFoldClosed: () => void; pinnedRow: string | undefined } {
  const [hasSeenWork] = useState(!isFolded);
  const [hasFolded, setHasFolded] = useState(false);
  const letGo = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(letGo.current);
    },
    [],
  );
  const onFoldClosed = () => {
    if (isFolded) {
      cancelAnimationFrame(letGo.current);
      letGo.current = requestAnimationFrame(() => {
        setHasFolded(true);
      });
    }
  };
  const { endedAt, foldedRowIds, rows } = turn;
  if (
    !hasSeenWork ||
    hasFolded ||
    endedAt === undefined ||
    foldedRowIds.size === 0
  ) {
    return { onFoldClosed, pinnedRow: undefined };
  }
  const lastFolded = rows.findLastIndex((row) => foldedRowIds.has(row.id));
  return {
    onFoldClosed,
    pinnedRow: rows
      .slice(lastFolded + 1)
      .find((row) => !foldedRowIds.has(row.id))?.id,
  };
}

/** Whether the turn is folded now, turning so when its wait for a summary runs out. */
function useIsFolded(turn: Turn): boolean {
  const foldsAt =
    turn.foldedRowIds.size > 0 && turn.endedAt
      ? turn.endedAt.getTime() + FOLD_WAIT_MS
      : undefined;
  const hasPassed = usePassed(foldsAt);
  return isTurnFolded(turn, hasPassed && foldsAt ? foldsAt : 0);
}

/**
 * A finished turn's work as one line, opening onto its rows. The line is as
 * tall as its words, so the room over it and under it is counted from them,
 * the same on both sides after words (`gapBetween`), with the usual height
 * to press: the wrapper takes the rest back.
 */
function WorkedRow({
  chatId,
  gap,
  isOpened,
  onToggle,
  turn,
}: {
  chatId: ChatId;
  gap: number;
  isOpened: boolean;
  onToggle: () => void;
  turn: Turn;
}) {
  const isReduced = useReducedMotion();
  const transition = isReduced ? { duration: 0 } : FOLD_TRANSITION;
  return (
    <motion.div
      animate={{
        height: "auto",
        opacity: 1,
        transitionEnd: { overflow: "visible" },
      }}
      className="flex min-w-0 flex-col"
      initial={{ height: 0, opacity: 0, overflow: "hidden" }}
      transition={transition}
    >
      <div className="-mb-1 flex flex-col" style={{ marginTop: gap - 4 }}>
        <RowLine
          isOpen={isOpened}
          label={workedLine(turn)}
          {...(turn.workFailed && { mark: <WarningMark /> })}
          onClick={onToggle}
          places={
            <Badges
              apps={turn.apps}
              files={turn.files}
              imageModels={turn.imageModels}
              sites={turn.sites}
            />
          }
          rowId={`worked:${turn.id}`}
          sweepsIn
        >
          <OpenedUnder>
            {isOpened && <OpenedWork chatId={chatId} turn={turn} />}
          </OpenedUnder>
        </RowLine>
      </div>
    </motion.div>
  );
}

/**
 * The rows the Worked row stands for, set in behind a rule. The room under
 * them, over the answer, opens with them, so the answer moves on one curve.
 */
function OpenedWork({ chatId, turn }: { chatId: ChatId; turn: Turn }) {
  const { drawn, onDraws } = useDrawnRows();
  const rows = turn.rows
    .filter((row) => turn.foldedRowIds.has(row.id))
    .map((row) => ({
      expected:
        row.kind === "activity" ? openedActivityEdges(row) : edgesOf(row),
      row,
    }));
  const { gaps } = rowGaps(
    rows.map(({ expected, row }) => ({
      edges: drawn.get(row.id) ?? expected,
      expected,
    })),
    openedGapBetween,
  );
  return (
    <div className="mt-1 mb-2 ml-px flex flex-col border-l border-border pl-3.75">
      {rows.map(({ expected, row }, index) => (
        <DrawnRow
          data-transcript-row={row.id}
          expected={expected}
          gap={gaps[index] ?? 0}
          id={row.id}
          key={row.id}
          mayBeBox={mayBeBox(row)}
          onDraws={onDraws}
        >
          {row.kind === "activity" ? (
            <FoldedActivityView chatId={chatId} row={row} />
          ) : row.kind === "text" ? (
            <FoldedWords chatId={chatId} part={row.part} />
          ) : (
            <RowView chatId={chatId} isLast={false} isLive={false} row={row} />
          )}
        </DrawnRow>
      ))}
    </div>
  );
}

function RowView({
  chatId,
  isLast,
  isLive,
  isNewest = false,
  isSummarizing = false,
  row,
  since,
  thought,
  videos,
}: {
  chatId: ChatId;
  isLast: boolean;
  isLive: boolean;
  /** Nothing comes after it in the chat. */
  isNewest?: boolean;
  isSummarizing?: boolean;
  /** A row of the turn, or the working line before it has a call (`useWorkingLine`). */
  row: TurnRow | (Omit<ActivityRow, "id"> & { id: string });
  /** When the working line's clock counts from. */
  since?: Date | undefined;
  thought?: StepPart;
  videos?: TurnVideos | undefined;
}) {
  const actions = use(TranscriptActionsContext);
  switch (row.kind) {
    case "activity": {
      return (
        <ActivityRowView
          chatId={chatId}
          isLive={isLive}
          isSummarizing={isSummarizing}
          row={row}
          since={since}
          thought={thought}
        />
      );
    }
    case "ask": {
      return <AskRow chatId={chatId} part={row.part} />;
    }
    case "chat-message": {
      return <ChatMessageLine row={row} />;
    }
    case "error": {
      return (
        <MessageError
          chatId={chatId}
          draws={row.draws}
          isAgentRunning={isLast && actions.isRunning}
          isCutOffInBar={actions.isCutOffInBar}
          isLastMessage={row.isLastMessage}
          isLatestAttempt={row.isLatestAttempt}
          message={row.message}
          onChooseModel={actions.onChooseModel}
          onModelChange={actions.onModelChange}
          onRunAgain={actions.onRunAgain}
        />
      );
    }
    case "note": {
      if (row.part.type === "data-modelChange") {
        return <ModelChangeNote data={row.part.data} />;
      }
      if (row.part.type === "data-videoEvent") {
        const { data } = row.part;
        // One whose space is above says so there.
        const unmade = data.videos.filter(
          ({ id, status }) =>
            status !== "made" &&
            videos?.landed.some(({ outcome }) => outcome.id === id),
        );
        return unmade.length === 0 ? null : (
          <VideoOutcomeNote data={{ videos: unmade }} />
        );
      }
      if (row.part.type === "data-taskEvent" && row.continues) {
        const { onRunAgain } = actions;
        return (
          <TaskEventNote
            data={row.part.data}
            {...(onRunAgain && {
              onContinue: () => {
                onRunAgain({ ifIdle: true });
              },
            })}
          />
        );
      }
      return row.part.type === "data-pageTakeover" ? (
        <PageTakeoverNote
          chatId={chatId}
          data={row.part.data}
          isNewest={isNewest}
        />
      ) : (
        <NoteRow chatId={chatId} part={row.part} />
      );
    }
    case "task": {
      return (
        <TaskCardRow
          {...(row.from && { from: row.from })}
          {...(row.name !== undefined && { name: row.name })}
          {...(row.sessionId && { sessionId: row.sessionId })}
          showsWork={isNewest}
          startedAt={row.startedAt}
        />
      );
    }
    case "text": {
      return (
        <div data-reply-row={row.part.metadata.id}>
          <AssistantMessage chatId={chatId} part={row.part} />
        </div>
      );
    }
    case "video-spaces": {
      return <VideoSpaces chatId={chatId} steps={row.steps} videos={videos} />;
    }
    case "videos": {
      const here = new Set(row.videos.map(({ id }) => id));
      return (
        <LandedClips
          arriving={videos?.arriving}
          chatId={chatId}
          clips={(videos?.landed ?? []).filter(({ outcome }) =>
            here.has(outcome.id),
          )}
        />
      );
    }
  }
}

/** A question or a sign-in: its card, or a quiet line once answered and folded. */
function AskRow({
  chatId,
  part,
}: {
  chatId: ChatId;
  part: SessionMessagePart.ToolPart;
}) {
  const actions = use(TranscriptActionsContext);
  return <ToolCallBody chatId={chatId} onRetry={actions.onRetry} part={part} />;
}

/** A note the person reads. */
function NoteRow({
  chatId,
  part,
}: {
  chatId: ChatId;
  part: SessionMessagePart.DataPart;
}) {
  return renderDataPart(part, chatId);
}
