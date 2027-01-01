import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { useModelList } from "@/client/hooks/use-model-list";
import { focusAfterPress } from "@/client/lib/keyboard-home";
import { DeveloperCause } from "@/client/components/developer-cause";
import { featuresAtom } from "@/client/atoms/features";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { copyTranscriptSelection } from "@/client/lib/clean-html";
import { feedbackReport } from "@/client/lib/problem-reports";
import {
  type MessageEditing,
  MessageEditingContext,
  type ShownVersion,
} from "@/client/components/transcript/message-editing";
import {
  QuoteSelection,
  type QuoteSelectionRef,
} from "@/client/components/transcript/quote-selection";
import { quotesOf } from "@/shared/message-quotes";
import { type FeedbackTag } from "@/shared/problem-reports";
import {
  type PromptDraftKey,
  promptDraftRefAtom,
} from "@/client/atoms/prompt-value";
import { DraftLinkChips } from "@/client/components/window/draft-link-chips";
import {
  draftLinksOf,
  withChatAttached,
  withDraftLinks,
} from "@/shared/window/draft-links";
import { ProjectOffer } from "@/client/components/window/project-offer";
import { ShellContext } from "@/client/components/window/shell-context";
import { projectCommand } from "@/client/lib/app-commands";
import { useChatOpenStep } from "@/client/lib/slow-chat-opens";
import { isLayerUp, keyboardPlace } from "@/client/lib/keyboard-place";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import {
  beginReplySendAtom,
  chatBoxesAtom,
  chatBoxWordsKey,
  failReplySendAtom,
  giveBackWordsAtom,
  keepUnsentReplyAtom,
  makeReplyAtom,
  replyInBox,
  replyLinksAtom,
  swapInReplyAtom,
  takeBackOpeningDraftAtom,
  takeBackReplyAtom,
  takeUpArrivedReplyAtom,
  takeUpBoxAtom,
} from "@/client/drafts/chat-box";
import { flushWords, hasWaitingWords } from "@/client/drafts/settle-words";
import {
  type Draft,
  holdsSomething,
  isOnItsWay,
  repliesOf,
} from "@/shared/drafts";
import { useAnsweredMutation } from "@/client/hooks/use-answered-mutation";
import {
  applyDraftOpsAtom,
  claimDraftAgainAtom,
  draftsAtom,
  updateDraftAtom,
} from "@/client/drafts/store";
import { captureException } from "@/client/lib/capture-exception";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
import { APPS_HREF, BROWSER_HREF } from "@/shared/window/window-tab";
import { useSavePickAsDefault } from "@/client/hooks/use-default-model-uri";
import { useFilesStartHref } from "@/client/hooks/use-files-start-href";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { useAgentSessionStatus } from "@/client/hooks/use-agent-session-status";
import { useContinueSession } from "@/client/hooks/use-continue-session";
import { useFirstDrawHold } from "@/client/hooks/use-first-draw-hold";
import { useTurnSettleWindow } from "@/client/hooks/use-turn-settle-window";
import {
  attachmentOf,
  itemsOf,
  unsentItems,
  useDraftStaging,
  useFolderItems,
} from "@/client/components/draft-staging";
import { reachModel } from "@/client/lib/model-status";
import {
  createMessageInOrderOptions,
  createMessageOptions,
  sendInOrder,
} from "@/client/lib/message-sends";
import { useKeptById, withKept } from "@/client/lib/kept-by-id";
import { cn, commandKeyHeld, osConventions } from "@/client/lib/utils";
import { NotificationsOffer } from "@/client/components/notifications-offer";
import {
  PermissionAsksFoot,
  type PickedSend,
} from "@/client/components/permission-asks";
import {
  QuestionDock,
  useQuestionDock,
} from "@/client/components/question-dock";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  modelChangeSincePreviousTurn,
  type LayoutRead,
  type SessionMessageDataPart,
  StoreId,
  type ChatId,
  type TakenBack,
  type TranscriptPart,
} from "@instrument-org/workspace/client";
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { atom, useAtomValue, useSetAtom, useStore } from "jotai";
import { isEqual, noop } from "radashi";
import {
  type ComponentProps,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { spokenMessage, toast } from "@/client/lib/toast";
import {
  type SentFrom,
  sentSpots,
  spotInView,
  suggestionSpot,
} from "@/client/lib/carry";
import { useArrivalFromNewTab } from "./use-arrival-from-new-tab";

import { useChatNote } from "../billing/chat-note";
import { ComposerDraftContext } from "../composer-draft-context";
import {
  type ChatModelConnection,
  ComputerMenu,
  ComputerPicker,
  kindOfURI,
  lineNameOf,
  modelNameOn,
  modelToMoveOn,
  newModelOn,
  useComputerChoice,
  useModelPickerThere,
} from "../computer-picker";
import { type WorkspaceDevice } from "../settings/computers-section";
import {
  useAsleepAWhile,
  keptHereBy,
  onlyHereName,
  onlyHereNote,
  TurnElsewhereLine,
  turnElsewhereNote,
  useTurnElsewhere,
} from "../transcript/turn-elsewhere";
import { useWorkspaceFolder } from "@/client/lib/output-folder";
import {
  type AttachedItem,
  PromptInput,
  type PromptInputRef,
} from "../prompt-input";
import { ScheduleBar, useScheduleBar } from "../schedule-bar";
import { SendingFilesContext } from "../sent-file-chips";
import { RepliesWaiting } from "../replies-waiting";
import { UnsentAskNote } from "../unsent-ask-note";
import {
  TRANSCRIPT_PREVIOUS_TURN_PEEK,
  TranscriptScrollContext,
} from "../transcript-scroll-context";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerFoot,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerScrollable,
} from "../ui/message-scroller";
import { glide } from "../ui/scroll-owner/scroll-owner";
import { LiveTranscriptSurface } from "../transcript/live-surface";
import { useRunningWork } from "../transcript/transcript-data";
import {
  messageCardEditsSaved,
  useMessageCardStates,
  useUntoldEdits,
} from "@/client/hooks/use-message-card-edits";
import {
  MessageKeys,
  type MessageKeysHandle,
} from "../transcript/message-keys";
import {
  CardPressesContext,
  cardsDrawnIn,
  MessageCardSendsContext,
  pressStateOf,
  messageCardKey,
  openCardForms,
} from "../message-card-sends";
import { LeftOpenLine, leftOpenOptions } from "../transcript/left-open-line";
import {
  closeEditAtom,
  editingMessagesAtom,
  openEditAtom,
} from "../transcript/open-edits";
import { NextStepsContext } from "../transcript/next-steps";
import { StoppedContext } from "../transcript/stopped-line";
import { Transcript } from "../transcript/transcript";
import { RoomWaitNotice } from "../room-wait-notice";
import { type WhenDoneActions } from "../transcript/when-done-cluster";
import {
  endedEditsAtom,
  takeEndedEditsAtom,
  whenDoneEditsAtom,
} from "../transcript/when-done-edits";
import {
  type KeptTranscript,
  newestReply,
  type NewestReply,
  useHasUnseenReply,
  useKeptTranscript,
} from "../transcript/kept-transcripts";
import { useTranscriptFeed } from "../transcript/use-transcript-feed";
import { setArchived } from "../window/chat-actions";
import { ReplyPlayer, usePlayerRoom } from "../listen/reply-player";
import { CARD_ROOM, CARD_TABLE_ROOM, ChatCard } from "../window/chat-card";
import { discardChat } from "../window/delete-chat";
import { chatListed, chatListOptions } from "../window/chat-list-query";
import { type ChatBadge, chatBadgeOf } from "@/shared/chat-need";
import { askChatHead } from "../window/chat-head-requests";
import { ChatLoading } from "../window/chat-loading";
import { useChatTasks } from "../window/child-tasks-query";
import { listDrawnIn, ListAnswersContext, listKey } from "../list-answers";
import { WindowContext } from "../window/context";
import { useGroupTab } from "../window/group-tab";
import { chatHref, newChatHref } from "@/shared/window/window-href";
import {
  type PendingPrompt,
  type SentFirst,
  pendingPrompt,
  settledPrompts,
  useSendingFiles,
  withSentSwitch,
} from "./pending-prompts";
import { TURN_GAP } from "../transcript/row-gaps";
import { FoldsOpenedByFind } from "../transcript/folds-opened-by-find";
import { ChatFind } from "./chat-find";
import { EditsGoingAlong, editsOf } from "./edits-going-along";
import { ReplyJump } from "./reply-jump";
import { ScrollToEndBridge } from "./scroll-to-end-bridge";

// How long a submitted prompt follows the transcript on its own before the
// session has to justify it. Long enough to cover starting a turn, short enough
// that a submit that never becomes one hands the idle transcript back.
const SUBMIT_FOLLOW_TIMEOUT_MS = 5000;

const NO_NEXT_STEPS: readonly string[] = [];

/** What a box that writes into no chat's reply reads for its reply. */
const noReplyLinksAtom = atom(undefined);

/** What a box that is no chat's own has of edits to give back. */
const noEndedEditsAtom = atom([]);

/** The most the transcript and the composer are wide: `max-w-3xl`. */
const COLUMN_MAX_PX = 768;

// The composer's whole box, notes inside it and buttons included: a share of
// the chat's height (`--conversation-height`), up to a handful of lines.
const CONVERSATION_COMPOSER_MAX_HEIGHT =
  "min(280px, max(7.5rem, calc(var(--conversation-height, 40rem) * 0.4)))";

/**
 * A chat's conversation: its transcript and its composer.
 *
 * Every prompt is sent the moment it is submitted, whether or not a turn is
 * running: the conversation never takes turns with the user, since its
 * session queues what arrives mid-turn and runs it the moment the turn ends.
 * Stop stands in Send's place while the box is empty, and stops the chat and
 * every task it started; typing turns it back into Send.
 */
export function ChatConversation({
  asks,
  composerLead,
  draftKey,
  layoutContext: givenLayoutContext,
  keptComputer,
  selectedModelChoice: initialModelChoice,
  modelConnection,
  modelURIElsewhere,
  selectedModelURI: initialSelectedModelURI,
  onSentStored,
  selectedSessionId,
  sendContext: givenSendContext,
  sentFirst,
  takesCaret = true,
  chatId,
}: {
  /**
   * Places marked in files that go with the next message, kept with the
   * reply in the box: drawn as pills in the composer's attachments row, and
   * enough to send with no words. `read` answers what the message carries.
   */
  asks?: {
    pills: ReactNode;
    read: () => Promise<SessionMessageDataPart.AsksDataPart | undefined>;
  };
  /** A chip at the head of the composer's box: what goes with the prompt besides its words. */
  composerLead?: ReactNode;
  /** Which draft the composer edits, and the one "Add to chat" in the transcript writes to. */
  draftKey: PromptDraftKey;
  /**
   * The computer kept for the chat's messages, by device id: `null` for
   * this one, absent before the person picked one.
   */
  keptComputer?: string | null;
  /**
   * The chat's tab group as a message goes, and what changed in it since the
   * chat's last message; read at the press, beside `sendContext`.
   */
  layoutContext?: () => LayoutRead | undefined;
  selectedModelChoice?: ModelChoice;
  /** The connection the chat's model setting names, on the computer it was chosen on. */
  modelConnection?: ChatModelConnection;
  /** The model chosen for the chat on another computer, while this one lacks it. */
  modelURIElsewhere?: AIGatewayModelURI.Type | undefined;
  selectedModelURI?: AIGatewayModelURI.Type;
  /** Called once the stored transcript has `sentFirst`'s message. */
  onSentStored?: () => void;
  selectedSessionId: StoreId.Session;
  /**
   * What the surface around this chat has on screen when a prompt is sent, so
   * "this folder" means the folder in view. Read at send time, since what is on
   * screen when the prompt is typed is what the words refer to.
   */
  sendContext: () => Promise<
    SessionMessageDataPart.ViewContextDataPart | undefined
  >;
  /**
   * What opens this session, sent a moment ago and not yet stored:
   * drawn as its first message, with the conversation at work under it,
   * until the stored one arrives, so a session shown from the press never
   * reads as empty on the way.
   */
  sentFirst?: SentFirst | undefined;
  /** Whether the composer takes the caret as it opens. */
  takesCaret?: boolean;
  chatId: ChatId;
}) {
  const appWindow = useContext(WindowContext);
  const shell = useContext(ShellContext);
  const tabId = useGroupTab()?.id;
  const id = chatId;

  const promptInputRef = useRef<PromptInputRef>(null);
  // Hooks the handlers below read go above them: the compiler memoizes no
  // function that reads a value a later hook call gives.
  const store = useStore();
  const promptEditorAtom = promptDraftRefAtom(draftKey);
  // Read here only for the caret's effect below: a handler reads the editor
  // from the store as it runs, so the handlers, and every part of the chat
  // they are handed to, stay the same as the editor comes and goes.
  const promptEditor = useAtomValue(promptEditorAtom);
  // The chat's own turn on another computer, while it has something to say
  // at the chat's end or over the box.
  const turnElsewhere = useTurnElsewhere(
    draftKey.scope === "chat" ? draftKey.chatId : undefined,
  );
  // A message moved while its first computer may be on it, or waiting for a
  // computer still on an earlier turn, stops as one running there does.
  const isRunningElsewhere =
    turnElsewhere?.status === "running" ||
    turnElsewhere?.status === "stopping" ||
    turnElsewhere?.status === "switching" ||
    (turnElsewhere?.status === "waiting" &&
      (turnElsewhere.movedFrom !== undefined ||
        turnElsewhere.onEarlierTurn === true));
  // A pick is the chat's computer on this one from then on; the person's
  // other devices don't follow it. This computer is kept as none.
  const { mutate: keepComputer } = useMutation(
    rpcClient.workspace.chats.setComputer.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the computer", { cause: error });
      },
      scope: { id: `chat-computer:${chatId}` },
    }),
  );
  // The picker opens on the computer picked here for the chat, or this one;
  // while a turn waits or runs on another, it names that one.
  const computerChoice = useComputerChoice(draftKey, {
    isElsewhere: turnElsewhere !== undefined,
    ...(keptComputer !== undefined && { kept: keptComputer }),
    onPick: (computer) => {
      if (draftKey.scope === "chat") {
        keepComputer({
          device: computer.thisDevice ? null : computer.device,
          id: chatId,
        });
      }
    },
    runsOn:
      turnElsewhere?.status === "waiting" ||
      turnElsewhere?.status === "running" ||
      turnElsewhere?.status === "stopping" ||
      turnElsewhere?.status === "switching"
        ? turnElsewhere.device
        : undefined,
  });
  const workspaceFolder = useWorkspaceFolder();
  const { isPending: isRunningHere, mutate: runHere } = useMutation(
    rpcClient.workspace.chats.runHere.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t run this message here", { cause: error });
      },
    }),
  );
  const { mutate: askAgain } = useMutation(
    rpcClient.workspace.chats.askAgain.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t send your message", { cause: error });
      },
    }),
  );
  const { mutate: moveTurn } = useMutation(
    rpcClient.workspace.chats.moveTurn.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t switch computers", { cause: error });
      },
    }),
  );
  const { isPending: isStartingNow, mutate: startMovedTurn } = useMutation(
    rpcClient.workspace.chats.startMovedTurn.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t run this message", { cause: error });
      },
    }),
  );
  // The message whose first computer finished it, once its note was put away.
  const [dismissedAsk, setDismissedAsk] = useState<string>();
  const messageKeysRef = useRef<MessageKeysHandle>(null);
  const quoteSelectionRef = useRef<QuoteSelectionRef>(null);
  // As text, so typing that leaves the quotes as they are draws nothing new.
  const [quoted, setQuoted] = useState("[]");
  const { attach: attachPromptInput, choose: chooseModel } =
    useModelPickerOpener(promptInputRef);
  const [composerDictating, setComposerDictating] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  useArrivalFromNewTab({
    columnRef: composerRef,
    contentRef,
    words: sentFirst?.words,
  });
  const conversationRef = useRef<HTMLDivElement>(null);
  const [isFindOpen, setFindOpen] = useState(false);
  const isCardOn = useAtomValue(featuresAtom).chat_files;
  // The files card is open at the right, and the conversation and the
  // composer keep out from under it.
  const [isCardBeside, setCardBeside] = useState(false);
  const [foldsOpenedByFind, setFoldsOpenedByFind] = useState<
    ReadonlySet<string>
  >(() => new Set());
  // The set as it was while the find holds the same turns open, as it holds
  // none when it opens with the chat, so every turn reading it stays drawn.
  const openFoldsForFind = (turns: ReadonlySet<string>) => {
    setFoldsOpenedByFind((was) =>
      was.size === turns.size && [...turns].every((turn) => was.has(turn))
        ? was
        : turns,
    );
  };
  // The find card's room above the transcript moves the rows only for a
  // reader at the very top, who is the one it is there for: anywhere else
  // the scroll takes up the room's change, so what is in view stays put.
  const findRoomRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const content = contentRef.current;
    const viewport = content?.closest<HTMLElement>(
      '[data-slot="message-scroller-viewport"]',
    );
    if (!content || !viewport) {
      return;
    }
    const room = Number.parseFloat(getComputedStyle(content).paddingTop);
    const was = findRoomRef.current;
    findRoomRef.current = room;
    if (was === undefined) {
      return;
    }
    if (viewport.scrollTop > 0) {
      viewport.scrollTop += room - was;
    } else {
      glide(content, was - room);
    }
  }, [isFindOpen]);
  const [isFollowingSubmit, setIsFollowingSubmit] = useState(false);
  const slideToSentRef =
    useRef<ReturnType<typeof useMessageScroller>["armSlide"]>(noop);

  // Taken apart, since the result is a new object every render and
  // `mutateAsync` is the same function throughout. Each send goes through
  // `sendInOrder`, and answers what became of its own message, where
  // `mutate` answers only for the latest.
  const claimAgain = useSetAtom(claimDraftAgainAtom);
  const { isPending: isSending, mutateAsync: sendMessage } = useMutation(
    createMessageInOrderOptions({
      claimAgain,
      onError: (error) => {
        toast.error("Couldn’t send your message", {
          cause: error,
          description: spokenMessage(error, ["FILE_NOT_FOUND"]),
        });
      },
    }),
  );
  const { isPending: isRunningAgain, mutate: runAgain } = useMutation(
    rpcClient.workspace.session.run.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t try again", { cause: error });
      },
    }),
  );

  const [modelChoice, setModelChoice] = useState(initialModelChoice);
  const [lastModelChoice, setLastModelChoice] = useState(initialModelChoice);
  if (!isEqual(initialModelChoice, lastModelChoice)) {
    setLastModelChoice(initialModelChoice);
    setModelChoice(initialModelChoice);
  }
  // What a send or a run says was chosen; a choice made for another model
  // says nothing, so a switch starts on the model's defaults.
  const sentChoice = modelChoice ?? null;
  const [selectedModelURI, setSelectedModelURI] = useState<
    AIGatewayModelURI.Type | undefined
  >(initialSelectedModelURI);
  const [lastInitialSelectedModelURI, setLastInitialSelectedModelURI] =
    useState(initialSelectedModelURI);
  // What another computer is asked for, until the person picks one here.
  const chosenModelURI =
    selectedModelURI === initialSelectedModelURI
      ? (modelURIElsewhere ?? selectedModelURI)
      : selectedModelURI;
  const modelPickerThere = useModelPickerThere({
    choice: computerChoice,
    onPick: (picked) => {
      // Picked from a note saying the other computer lacks the model: the
      // message goes to it again on this one.
      if (
        turnElsewhere?.status === "refused" &&
        turnElsewhere.reason === "no-model"
      ) {
        askAgain({
          id: chatId,
          model: picked,
        });
      }
    },
    ownConnection:
      selectedModelURI === initialSelectedModelURI
        ? modelConnection
        : undefined,
    ownURI: chosenModelURI,
  });

  if (initialSelectedModelURI !== lastInitialSelectedModelURI) {
    setLastInitialSelectedModelURI(initialSelectedModelURI);
    setSelectedModelURI(initialSelectedModelURI);
  }

  // A pick is the chat's model from that moment, so a turn the chat starts
  // itself, such as a task's event waking it, runs on what is on screen. One
  // scope keeps the picks in order.
  const { mutate: saveModel } = useMutation(
    rpcClient.workspace.chats.setModel.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the model", { cause: error });
      },
      scope: { id: `chat-model:${chatId}` },
    }),
  );
  // A pick in a chat is also the model new chats start with, as a send from
  // a new chat makes it, but not one in a scheduled chat.
  const saveDefaultModel = useSavePickAsDefault(chatId);
  const pickModel = (
    modelURI: AIGatewayModelURI.Type,
    choice: ModelChoice | undefined,
  ) => {
    setSelectedModelURI(modelURI);
    setModelChoice(choice);
    saveModel({ id: chatId, modelChoice: choice ?? null, modelURI });
    saveDefaultModel({ choice, modelURI });
  };
  const pickModelChoice = (choice: ModelChoice | undefined) => {
    if (selectedModelURI) {
      pickModel(selectedModelURI, choice);
    } else {
      setModelChoice(choice);
    }
  };

  const keptTranscript = useKeptTranscript(selectedSessionId);
  const messagesQuery = useTranscriptFeed({
    id,
    sessionId: selectedSessionId,
  });
  useChatOpenStep(id, "turns", {
    isReached: messagesQuery.data !== undefined,
    readAt: messagesQuery.dataUpdatedAt,
  });
  const {
    isAgentAlive,
    isAgentRunning,
    isChatAlive,
    isChatRunning,
    roomWait,
    whenDone,
  } = useAgentSessionStatus({
    id,
    sessionId: selectedSessionId,
  });
  const stopChat = useAnsweredMutation(
    rpcClient.workspace.session.stop.mutationOptions(),
  );
  const undoSendMessage = useAnsweredMutation(
    rpcClient.workspace.session.undoSend.mutationOptions(),
  );
  const { mutate: sendQueuedNow } = useMutation(
    rpcClient.workspace.session.sendQueuedNow.mutationOptions(),
  );
  const editWhenDone = useAnsweredMutation(
    rpcClient.workspace.session.editWhenDone.mutationOptions(),
  );
  const removeWhenDone = useAnsweredMutation(
    rpcClient.workspace.session.removeWhenDone.mutationOptions(),
  );
  const { mutate: sendWhenDoneNow } = useMutation(
    rpcClient.workspace.session.sendWhenDoneNow.mutationOptions(),
  );
  const { mutate: stopAndSend } = useMutation(
    rpcClient.workspace.session.stopAndSend.mutationOptions(),
  );

  const messages = messagesQuery.data?.messages ?? [];
  // What was sent and is not stored yet, drawn after what is: see PendingPrompt.
  const [pending, setPending] = useState<PendingPrompt[]>(() => {
    const first =
      sentFirst &&
      pendingPrompt({
        ...(sentFirst.items && { items: sentFirst.items }),
        // None of the chat's messages came before it.
        messages: [],
        prompt: sentFirst.words,
        sessionId: selectedSessionId,
      });
    return first ? [first] : [];
  });
  const [sentSwitch, setSentSwitch] = useState<PendingPrompt>();
  // The key each sent message was drawn under before it was stored, which its
  // stored copy goes on with, so the element on its way up stays the same one.
  const [turnKeys, setTurnKeys] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const settled = settledPrompts(pending, messages);
  let unsettled = pending;
  if (settled.size > 0) {
    const stored = new Set(settled.values());
    unsettled = pending.filter((entry) => !stored.has(entry));
    setPending(unsettled);
    setTurnKeys(
      new Map([
        ...turnKeys,
        ...[...settled].map(
          ([storedId, { message }]) => [storedId, message.id] as const,
        ),
      ]),
    );
  }
  const isWaitingToSettle = unsettled.length > 0;
  const { data: modelsData } = useModelList();
  // What the person might send next, offered under the chat's last reply
  // once the chat is at rest.
  const { data: nextMessages, isPending: isNextPending } = useQuery(
    rpcClient.workspace.chats.live.nextMessages.experimental_liveOptions({
      input: { id },
    }),
  );
  const [isBoxEmpty, setIsBoxEmpty] = useState(true);
  const questionDock = useQuestionDock(id);
  const cardStates = useMessageCardStates(id);
  // Read here too, so turning it off takes a standing suggestion away at once.
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const unsettledHere = unsettled.filter(
    (entry) => entry.message.metadata.sessionId === selectedSessionId,
  );
  // The stored messages themselves while nothing waits, so the transcript
  // redraws only when they change.
  const shownMessages =
    unsettledHere.length === 0
      ? messages
      : [...messages, ...unsettledHere.map((entry) => entry.message)];
  const sendingFiles = useSendingFiles(unsettled);
  // What a send reads as it is made, current as of the last render.
  const atSend = useRef({
    isAgentAlive,
    layoutContext: givenLayoutContext,
    messages,
    modelsData,
    selectedSessionId,
    sendContext: givenSendContext,
    unsettled,
  });
  useLayoutEffect(() => {
    atSend.current = {
      isAgentAlive,
      layoutContext: givenLayoutContext,
      messages,
      modelsData,
      selectedSessionId,
      sendContext: givenSendContext,
      unsettled,
    };
  });
  // The window's reads at the press, made once: the window hands new ones
  // each time it redraws, which would redraw the transcript with it.
  const [{ layoutContext, sendContext }] = useState(() => ({
    layoutContext: () => atSend.current.layoutContext?.(),
    sendContext: () => atSend.current.sendContext(),
  }));
  /**
   * Draws the prompt at once, and hands back how to take it away again should
   * the send fail. Made once, reading what the last render saw, so the
   * handlers that send keep their identity while a reply streams in.
   */
  const [showPending] = useState(
    () =>
      (
        prompt: string,
        modelURI: AIGatewayModelURI.Type,
        {
          items,
          listAnswer,
          messageAction,
        }: {
          items?: readonly AttachedItem[] | undefined;
          listAnswer?: SessionMessageDataPart.ListAnswerDataPart | undefined;
          messageAction?:
            | SessionMessageDataPart.MessageActionDataPart
            | undefined;
        } = {},
      ) => {
        const now = atSend.current;
        // A message on another model runs as a turn of its own, stopping the one
        // going on. With another message still waiting, the turn that one starts
        // records the switch, so the line is left to it.
        const isFirstWaiting =
          now.unsettled.length === 0 &&
          (!now.isAgentAlive || now.messages.at(-1)?.role === "assistant");
        const model = isFirstWaiting
          ? reachModel(now.modelsData, modelURI).model
          : undefined;
        const entry = pendingPrompt({
          change:
            model &&
            modelChangeSincePreviousTurn({ messages: now.messages, model }),
          ...(items && { items }),
          ...(listAnswer && { listAnswer }),
          ...(messageAction && { messageAction }),
          messages: now.messages,
          prompt,
          sessionId: now.selectedSessionId,
        });
        if (entry) {
          setPending((current) => [...current, entry]);
          setSentSwitch(entry);
        }
        return () => {
          setPending((current) => current.filter((other) => other !== entry));
          setSentSwitch((current) => (current === entry ? undefined : current));
        };
      },
  );
  const isSentStored = sentFirst !== undefined && messages.length > 0;
  const noteSentStored = useEffectEvent(() => {
    onSentStored?.();
  });
  useEffect(() => {
    if (isSentStored) {
      noteSentStored();
    }
  }, [isSentStored]);
  const messageError = messagesQuery.error;
  // What stands under a chat's last reply (its suggested next messages, the
  // line reopening its tabs, the cards over the reply box) would push it up by
  // coming a moment later, a sent message card would show the words it was
  // written with, and a finished task reads as starting until the
  // chat's tasks are in.
  const { isPending: isLeftOpenPending } = useQuery(leftOpenOptions(chatId));
  const { isPending: isTasksPending } = useChatTasks(chatId);
  const isHeldForRest = useFirstDrawHold({
    applies: sentFirst === undefined,
    isAnswered:
      !isLeftOpenPending &&
      !isNextPending &&
      !isTasksPending &&
      questionDock.isAnswered &&
      cardStates !== undefined,
    isReady: messagesQuery.data !== undefined,
  });
  const isLoadingMessages = messagesQuery.isLoading || isHeldForRest;
  const refetch = messagesQuery.refetch;

  // The live session takes over following the transcript as soon as it reports
  // itself alive, so the submit's own reason to follow ends there.
  if (isFollowingSubmit && isAgentAlive) {
    setIsFollowingSubmit(false);
  }

  // A task's preview grows in this transcript after the session that started
  // it stops, so any live session of the chat is output arriving.
  const isSettlingTurn = useTurnSettleWindow(isChatAlive);
  const isFollowingOutput = isChatAlive || isFollowingSubmit || isSettlingTurn;

  // A question the chat is stopped on, or a reply that stopped short, which a
  // reader scrolled back from the end is told about by the scroll button
  // rather than taken down to.
  const { data: badge } = useQuery({
    ...chatListOptions(),
    select: (chats) =>
      chatBadgeOf(chats.find((chat) => chat.id === id)) ?? null,
  });
  const isWaiting = badge === "asking";
  const scheduleBar = useScheduleBar({
    chatId: id,
    isWorking: isChatRunning || isRunningElsewhere,
    messages: shownMessages,
  });
  const { data: isStopped = false } = useQuery({
    ...chatListOptions(),
    select: (chats) =>
      chats.find((chat) => chat.id === id)?.status === "stopped",
  });
  const sendStopFeedback =
    preferences?.offerFeedback === false
      ? undefined
      : (tag: FeedbackTag) => {
          openReportDialog(
            feedbackReport({ chatId: id, surface: "stopped", tag }),
          );
        };
  const { data: isArchived = false } = useQuery({
    ...chatListOptions(),
    select: (chats) => chats.find((chat) => chat.id === id)?.archived === true,
  });

  // A submit that never becomes a turn would otherwise leave an idle transcript
  // following forever.
  useEffect(() => {
    if (!isFollowingSubmit) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setIsFollowingSubmit(false);
    }, SUBMIT_FOLLOW_TIMEOUT_MS);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [isFollowingSubmit]);

  const { handleContinue } = useContinueSession({
    id,
    modelURI: selectedModelURI,
    sessionId: selectedSessionId,
  });

  const queryClient = useQueryClient();
  const latestWindow = useRef(appWindow);
  useLayoutEffect(() => {
    latestWindow.current = appWindow;
  });

  // Editing a sent message, kept until it is sent or canceled
  // (`open-edits.ts`), and looking back at one's earlier versions: nothing is
  // kept of where it was looking.
  const [editingMessage] = useKeptById(editingMessagesAtom, id);
  const openEdit = useSetAtom(openEditAtom);
  const closeEdit = useSetAtom(closeEditAtom);
  const [shownVersion, setShownVersion] = useState<ShownVersion>();
  const versionQuery = useQuery(
    rpcClient.workspace.message.version.queryOptions({
      enabled: shownVersion !== undefined,
      input: shownVersion
        ? {
            edited: shownVersion.version,
            id,
            sessionId: selectedSessionId,
          }
        : skipToken,
    }),
  );
  const { isPending: isSendingEdit, mutate: sendEdit } = useMutation(
    createMessageOptions({
      onError: (error) => {
        toast.error("Couldn’t send your edit", { cause: error });
      },
      // Here rather than on the send, whose own callbacks never run once the
      // chat is no longer drawn.
      onSuccess: (_sent, { edits }) => {
        if (edits !== undefined) {
          closeEdit({
            chatId: id,
            message: StoreId.MessageSchema.parse(edits),
          });
        }
      },
    }),
  );
  const isOwnSession = draftKey.scope === "chat";
  const messageEditing: MessageEditing | undefined =
    isOwnSession &&
    !isArchived &&
    !isRunningElsewhere &&
    turnElsewhere?.status !== "waiting"
      ? {
          editing: editingMessage,
          isSending: isSendingEdit,
          modelChoice,
          modelURI: selectedModelURI,
          onCancel: () => {
            if (editingMessage !== undefined) {
              closeEdit({ chatId: id, message: editingMessage });
            }
            store.get(promptEditorAtom)?.focus();
          },
          onEdit: (message) => {
            openEdit({ chatId: id, message });
          },
          onModelChange: pickModel,
          onModelChoiceChange: pickModelChoice,
          onSend: (
            message,
            { files, folders, modelChoice: chosen, modelURI, prompt },
          ) => {
            const layout = layoutContext();
            sendEdit(
              {
                edits: message,
                files,
                folders,
                id,
                ...(layout ? { layout } : {}),
                modelChoice: chosen ?? null,
                modelURI,
                prompt,
                sessionId: selectedSessionId,
              },
              {
                onSuccess: () => {
                  setIsFollowingSubmit(true);
                  slideToSentRef.current();
                  store.get(promptEditorAtom)?.focus();
                },
              },
            );
          },
          onShowVersion: (versions, version) => {
            setShownVersion(
              version === versions.at(-1) ? undefined : { version, versions },
            );
          },
          ...(shownVersion && { shown: shownVersion }),
        }
      : undefined;
  const standing = shownVersion?.versions.at(-1);
  const versionFrom = shownMessages.findIndex(({ id: at }) => at === standing);
  // An edit made elsewhere while looking back takes the view to what stands.
  if (shownVersion && messages.length > 0 && versionFrom === -1) {
    setShownVersion(undefined);
  }
  const isLookingBack =
    shownVersion !== undefined &&
    versionFrom !== -1 &&
    versionQuery.data !== undefined;
  const hasScheduleBar = scheduleBar.state !== undefined && !isLookingBack;
  const isCutOffInBar = hasScheduleBar && scheduleBar.state?.id === "cutOff";
  const transcriptMessages = withSentSwitch(
    isLookingBack
      ? [...shownMessages.slice(0, versionFrom), ...versionQuery.data]
      : shownMessages,
    isAgentAlive || isFollowingSubmit ? sentSwitch : undefined,
  );
  // A new chat up to the reply, opened in a tab of its own beside this one.
  // The window opens only a chat its list has, so the branch's row goes in
  // the list first, and the open waits for the window drawn with it.
  const handleBranch = async (upTo: StoreId.Message) => {
    const { id: branch, listed } = await rpcClient.workspace.chats.branch.call({
      id: chatId,
      upTo,
      ...(isLookingBack && { version: shownVersion.version }),
    });
    await chatListed(queryClient, listed);
    latestWindow.current?.openScreen(chatHref(branch), { gesture: "newTab" });
  };

  const handleRetry = (prompt: string) => {
    if (!selectedModelURI) {
      toast.info("No model selected", {
        action: { label: "Choose a model", onClick: chooseModel },
      });
      return;
    }
    void sendInOrder(id, async (earlier) => {
      await earlier;
      await sendMessage({
        id,
        modelChoice: sentChoice,
        modelURI: selectedModelURI,
        prompt,
        sessionId: selectedSessionId,
      });
    }).catch(noop);
  };

  // The failed turn again, with nothing said on the user's behalf: the agent
  // runs over the session as it stands and answers the request already in it.
  const handleRunAgain = (
    modelURI = selectedModelURI,
    options?: { ifIdle: boolean },
  ) => {
    if (!modelURI) {
      toast.info("No model selected", {
        action: { label: "Choose a model", onClick: chooseModel },
      });
      return;
    }
    runAgain({
      id,
      ifIdle: options?.ifIdle,
      modelChoice: sentChoice,
      modelURI,
      sessionId: selectedSessionId,
    });
  };

  const chatNote = useChatNote({
    chatId: id,
    isAgentRunning,
    messages,
    modelURI: selectedModelURI,
    onContinue: handleRunAgain,
  });

  const isActiveTab = useIsActiveTab();
  const filesHref = useFilesStartHref();
  // The chat's height, for the question's choices to stop at a share of it
  // and scroll: a length the composer's own column, which grows with them,
  // cannot give. Set on the element rather than through state, so a pane
  // being dragged wider redraws nothing.
  useLayoutEffect(() => {
    const conversation = conversationRef.current;
    const composer = composerRef.current;
    if (!conversation || !composer) {
      return;
    }
    const observer = new ResizeObserver(() => {
      composer.style.setProperty(
        "--conversation-height",
        `${conversation.clientHeight}px`,
      );
    });
    observer.observe(conversation);
    return () => {
      observer.disconnect();
    };
  }, []);
  // The reply the box is writing into, where it is writing into a chat's:
  // the message says which draft it came from, and the draft goes once that
  // message is written.
  const untoldNow = useUntoldEdits(id);
  const drafts = useAtomValue(draftsAtom);
  const boxes = useAtomValue(chatBoxesAtom);
  const makeReply = useSetAtom(makeReplyAtom);
  const updateDraft = useSetAtom(updateDraftAtom);
  const beginReplySend = useSetAtom(beginReplySendAtom);
  const failReplySend = useSetAtom(failReplySendAtom);
  const keepUnsentReply = useSetAtom(keepUnsentReplyAtom);
  const applyDraftOps = useSetAtom(applyDraftOpsAtom);
  const swapInReplyDraft = useSetAtom(swapInReplyAtom);
  const takeBackReply = useSetAtom(takeBackReplyAtom);
  const takeBackOpeningDraft = useSetAtom(takeBackOpeningDraftAtom);
  const giveBackWords = useSetAtom(giveBackWordsAtom);
  const setWhenDoneEdits = useSetAtom(whenDoneEditsAtom);
  const takeEndedEdits = useSetAtom(takeEndedEditsAtom);
  const takeUpBox = useSetAtom(takeUpBoxAtom);
  const boxChat = draftKey.scope === "chat" ? draftKey.chatId : undefined;
  // What the box's handlers read of its reply: its id and what it names,
  // which a write of its words leaves as they were.
  const replyLinks = useAtomValue(
    boxChat === undefined ? noReplyLinksAtom : replyLinksAtom(boxChat),
  );
  // The box writes into the reply it first shows, whatever arrives after.
  useLayoutEffect(() => {
    if (boxChat !== undefined) {
      takeUpBox(boxChat);
    }
  }, [boxChat, takeUpBox]);
  const replyDraft =
    draftKey.scope === "chat"
      ? replyInBox(drafts, boxes, draftKey.chatId)
      : undefined;
  // A message left for another computer while this one runs the chat would
  // start a second turn there, so it runs here until the chat is at rest.
  const sendsOn = isChatRunning ? undefined : computerChoice.sendsOn;
  // The model it runs on there, out of what that computer lists.
  const modelThere = sendsOn === undefined ? undefined : modelPickerThere.model;
  // What a message typed or picked here says of the computer it goes to.
  const runOn = sendsOn !== undefined && {
    ...(computerChoice.modelChoice && { choice: computerChoice.modelChoice }),
    device: sendsOn,
    ...(modelThere && { model: modelThere }),
  };
  const elsewhereComputer = computerChoice.computers.find(
    (device) => device.device === turnElsewhere?.device,
  );
  const elsewhereName = lineNameOf(turnElsewhere?.device ?? "", computerChoice);
  const isElsewhereAsleep = useAsleepAWhile(elsewhereComputer);
  // The message under way, which a pick in the computer menu moves.
  const runsOnNow =
    turnElsewhere?.status === "waiting" ||
    turnElsewhere?.status === "running" ||
    turnElsewhere?.status === "switching"
      ? turnElsewhere.device
      : isAgentRunning
        ? computerChoice.here
        : undefined;
  // What the chat's model is called: by this computer's list, or another
  // computer's where nothing here lists it.
  const modelHere = reachModel(modelsData, selectedModelURI).model;
  const ownModelName =
    modelHere?.name ??
    modelNameOn(computerChoice.computers, kindOfURI(selectedModelURI));
  const isTurnRefusedHere =
    turnElsewhere?.status === "refused" &&
    turnElsewhere.device === computerChoice.here;
  const moveTo = (device: string) => {
    const computer = computerChoice.computers.find(
      (each) => each.device === device,
    );
    if (!computer) {
      return;
    }
    computerChoice.pick(device);
    const model = modelToMoveOn({
      asked: turnElsewhere?.model,
      computer,
      ownName: ownModelName,
      ownURI: computer.thisDevice ? selectedModelURI : chosenModelURI,
    });
    moveTurn({ device, id: chatId, ...(model && { model }) });
  };
  const computerMove =
    runsOnNow === undefined || workspaceFolder === undefined
      ? undefined
      : {
          from: runsOnNow,
          newModelOn: (computer: WorkspaceDevice) =>
            newModelOn({
              asked: turnElsewhere?.model,
              computer,
              ownName: ownModelName,
              ownURI: computer.thisDevice ? selectedModelURI : chosenModelURI,
            }),
          onlyHere: keptHereBy(messages, workspaceFolder),
          onMove: moveTo,
        };
  const focusBox = () => {
    promptEditor?.focus();
  };
  // Beside Run here, for a message waiting on a computer asleep.
  const awakeComputer = computerChoice.computers.find(
    (device) =>
      !device.thisDevice &&
      device.device !== turnElsewhere?.device &&
      device.state?.state === "awake",
  );
  // A file or folder the box takes that is only on this computer, which
  // another computer can't be sent.
  const onlyHere =
    sendsOn === undefined || workspaceFolder === undefined
      ? undefined
      : onlyHereName(replyDraft, workspaceFolder);
  const note =
    (onlyHere !== undefined &&
      onlyHereNote({
        fileName: onlyHere,
        name: computerChoice.nameOf(sendsOn ?? "") ?? "the other computer",
        onRunHere: () => {
          if (computerChoice.here !== undefined) {
            computerChoice.pick(computerChoice.here);
          }
        },
      })) ||
    (turnElsewhere &&
      (dismissedAsk === undefined || turnElsewhere.askId !== dismissedAsk) &&
      turnElsewhereNote({
        asleep: isElsewhereAsleep,
        // The picker over the box lists that computer's models.
        canChooseModel:
          computerChoice.sendsOn === turnElsewhere.device &&
          (modelPickerThere.pickerProps.models?.length ?? 0) > 0,
        fromName: lineNameOf(turnElsewhere.movedFrom ?? "", computerChoice),
        isHere: isTurnRefusedHere,
        isRunningHere,
        modelName:
          modelNameOn(computerChoice.computers, turnElsewhere.model) ??
          turnElsewhere.model?.name,
        name: elsewhereName,
        ...(awakeComputer && {
          offer: {
            name: awakeComputer.name,
            onRun: () => {
              moveTo(awakeComputer.device);
            },
          },
        }),
        onChooseModel: chooseModel,
        onDismiss: () => {
          setDismissedAsk(turnElsewhere.askId);
        },
        onRunHere: () => {
          if (isTurnRefusedHere) {
            // On the model the box has now.
            askAgain({
              id: chatId,
              ...(modelHere && {
                model: {
                  id: modelHere.canonicalId,
                  name: modelHere.name,
                  provider: modelHere.params.provider,
                },
              }),
            });
            return;
          }
          // Another computer may have begun on it, which stops it there.
          if (turnElsewhere.movedFrom && computerChoice.here !== undefined) {
            moveTo(computerChoice.here);
          } else {
            runHere({ id: chatId });
          }
        },
        onTryAgain: () => {
          askAgain({ id: chatId });
        },
        turn: turnElsewhere,
      })) ||
    chatNote;
  const boxReplyId = replyDraft?.id;
  // What was pasted into a reply goes into that draft's own folder, so it
  // outlasts a relaunch and is the one copy the chat is sent.
  const staging = useDraftStaging({
    apply: (ops) => {
      void applyDraftOps(ops);
    },
    draftFor: (make) => {
      if (draftKey.scope !== "chat") {
        return undefined;
      }
      if (boxReplyId !== undefined) {
        return boxReplyId;
      }
      // A paste can arrive before any words have settled into a reply, and
      // it is on disk the moment it arrives, so the reply is made for it.
      return make ? makeReply({ chatId: draftKey.chatId }) : undefined;
    },
    input: promptInputRef,
  });
  useFolderItems({
    draft: replyDraft,
    input: promptInputRef,
    staging,
  });
  /**
   * Puts one of the chat's other waiting replies in the box: the box writes
   * into it from here, and is given its words and what was attached to it.
   * Not while the box is dictating, whose words belong to the reply in it.
   */
  const swapInReply = (draftId: string) => {
    if (draftKey.scope !== "chat" || composerDictating) {
      return;
    }
    const picked = swapInReplyDraft({
      chatId: draftKey.chatId,
      draftId,
      words: promptInputRef.current?.snapshot().prompt ?? "",
    });
    if (!picked) {
      return;
    }
    promptInputRef.current?.swapIn({
      items: itemsOf(picked),
      prompt: picked.words,
    });
    const editor = store.get(promptEditorAtom);
    editor?.focus();
    editor?.moveCaretToEnd();
  };
  /**
   * The words of an edit whose message went without them, the person's again
   * as a Stop gives words back: in the box, or beside it when something is
   * there.
   */
  const giveBackEdit = (words: string) => {
    if (draftKey.scope !== "chat") {
      return;
    }
    flushWords(chatBoxWordsKey(draftKey.chatId));
    const shown = promptInputRef.current?.snapshot();
    const inBox = giveBackWords({
      chatId: draftKey.chatId,
      isBoxEmpty:
        !composerDictating &&
        shown?.prompt.trim() === "" &&
        shown.items.length === 0,
      words,
    });
    if (inBox) {
      promptInputRef.current?.swapIn({ items: [], prompt: words });
    }
  };

  /**
   * Messages the Stop or Undo send took back: the drafts they were sent from
   * are the person's again, exactly as they were. A reply goes in the box
   * where the box is still empty, and otherwise waits beside it, its marked
   * places with it either way. Words alone that come back with it join it in
   * the box, one message per line, so a run of queued messages comes back as
   * one. A chat's opening draft, coming back alone with nothing typed since
   * and no reply waiting, turns the tab back into the new chat it was sent
   * from, or waits among the drafts where the chat's last tab has closed, and
   * the chat, left with nothing, is removed. Two presses of Stop can both be answered
   * with one draft, which the first gives back.
   */
  const giveBack = ({ draftIds }: TakenBack) => {
    const stored = store.get(draftsAtom).filter(isOnItsWay);
    const [draft, ...more] = draftIds.flatMap(
      (draftId) => stored.find((each) => each.id === draftId) ?? [],
    );
    if (draftKey.scope !== "chat" || draft === undefined) {
      return;
    }
    const draftId = draft.id;
    const replyChatId = draftKey.chatId;
    // Words typed since the send are a reply of their own by now, which the
    // box writes into; the empty write the send's clearing left is nothing.
    flushWords(chatBoxWordsKey(replyChatId));
    const shown = promptInputRef.current?.snapshot();
    const isEmptyNow =
      !composerDictating &&
      shown?.prompt.trim() === "" &&
      shown.items.length === 0;
    const router = tabId === undefined ? undefined : getGroupTabRouter(tabId);
    const isTabHere = router !== undefined;
    if (
      more.length === 0 &&
      (isTabHere ? isEmptyNow : shown === undefined) &&
      takeBackOpeningDraft({ chatId: replyChatId, draftId, isTabHere })
    ) {
      router?.history.replace(newChatHref(draftId));
      discardChat(queryClient, replyChatId).catch(captureException);
      return;
    }
    const taken = takeBackReply({
      chatId: replyChatId,
      draftId,
      isBoxEmpty: isEmptyNow,
    });
    if (taken === undefined) {
      return;
    }
    const isWordsAlone = (each: Draft) =>
      !holdsSomething({ ...each, words: "" });
    const joined = taken.inBox ? more.filter(isWordsAlone) : [];
    for (const each of more) {
      if (joined.includes(each)) {
        void applyDraftOps([{ id: each.id, type: "release" }]);
      } else {
        takeBackReply({
          chatId: replyChatId,
          draftId: each.id,
          isBoxEmpty: false,
        });
      }
    }
    // Read before those joined are gone, which would say they were sent.
    const edited = takeEndedEdits(replyChatId);
    void applyDraftOps(joined.map((each) => ({ id: each.id, type: "remove" })));
    if (taken.inBox) {
      promptInputRef.current?.swapIn({
        items: itemsOf(taken.draft),
        prompt: [taken.draft, ...joined].map(({ words }) => words).join("\n"),
      });
      const editor = store.get(promptEditorAtom);
      editor?.focus();
      editor?.moveCaretToEnd();
    }
    if (edited) {
      giveBackEdit(edited.words);
    }
  };
  // A reply started for this chat elsewhere (another window, another device)
  // while this box writes into nothing and has nothing in it is taken up
  // here, words and attachments, so one chat never ends up with two replies.
  // Only one this box has not seen before: a reply already waiting beside
  // the box stays there.
  const takeUpArrivedReply = useSetAtom(takeUpArrivedReplyAtom);
  const seenReplies = useRef<{ chatId: ChatId; ids: Set<string> }>(undefined);
  const takeUpArrived = useEffectEvent(() => {
    if (boxChat === undefined) {
      return;
    }
    const replyIds = repliesOf(drafts, boxChat).map((draft) => draft.id);
    const seen = seenReplies.current;
    if (seen?.chatId !== boxChat) {
      seenReplies.current = { chatId: boxChat, ids: new Set(replyIds) };
      return;
    }
    // Empty as the box says (no words, nothing attached, nobody dictating),
    // with no words of its own still on their way to a reply.
    const arrived =
      isBoxEmpty && !hasWaitingWords(chatBoxWordsKey(boxChat))
        ? takeUpArrivedReply({ chatId: boxChat, known: seen.ids })
        : undefined;
    for (const replyId of replyIds) {
      seen.ids.add(replyId);
    }
    if (arrived) {
      promptInputRef.current?.swapIn({
        items: itemsOf(arrived),
        prompt: arrived.words,
      });
    }
  });
  useEffect(() => {
    takeUpArrived();
  }, [drafts, boxChat]);
  // What the chat's reply draft holds besides its words is drawn back into
  // the box as the chat opens: its words come from the draft on their own,
  // and what was pasted into it would otherwise be in the draft's folder
  // with nothing on screen saying so.
  const drawnFor = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (
      draftKey.scope !== "chat" ||
      drawnFor.current === draftKey.chatId ||
      promptInputRef.current === null
    ) {
      return;
    }
    drawnFor.current = draftKey.chatId;
    const items = itemsOf(replyDraft);
    if (items.length > 0) {
      promptInputRef.current.restoreItems(items);
    }
    // Every render until the box is there to draw into, and once per chat.
  });
  // A chat coming on screen is a place to reply from, so the caret lands
  // in the field as it opens, unless it opened on the side of a tab group
  // without the keyboard (`takesCaret`).
  useLayoutEffect(() => {
    if (!takesCaret || !isActiveTab) {
      return;
    }
    return focusAfterPress(() => {
      promptEditor?.focus();
      promptEditor?.moveCaretToEnd();
    });
  }, [isActiveTab, selectedSessionId, promptEditor, takesCaret]);

  // A chat's plus opens things beside the chat: the web's starting view and
  // the computer each as a tab of their own, and Apps where one is connected.
  const places = appWindow
    ? {
        computerName: osConventions().computer,
        onOpenApps: () => {
          appWindow.openScreen(APPS_HREF, { from: { kind: "conversation" } });
        },
        onOpenComputer: () => {
          appWindow.openScreen(filesHref, { from: { kind: "conversation" } });
        },
        onOpenWeb: () => {
          appWindow.openScreen(BROWSER_HREF, {
            from: { kind: "conversation" },
          });
        },
      }
    : undefined;

  // Ahead of the handlers that read them: with this state hook between
  // them and `cardStatesByKey`, the compiler keeps none of those handlers.
  // A card's button, from the press until the message it sent is stored: its
  // words and the cards it is for, each with the press it had before.
  // The person's edits, by key, they took out of the next message, and the
  // ones a message on its way carries.
  const [editsLeftOut, setEditsLeftOut] = useState<readonly string[]>([]);
  const [editsOnTheWay, setEditsOnTheWay] = useState<readonly string[]>([]);
  const [cardForms] = useState(openCardForms);
  const [pressedCard, setPressedCard] = useState<{
    action: string;
    before: Map<string, string | undefined>;
  }>();
  const cardStatesByKey = new Map(
    cardStates?.map((state) => [messageCardKey(state.card), state]),
  );
  const listAnswers = new Map(
    messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "data-listAnswer"
          ? [[listKey(part.data.list), part.data] as const]
          : [],
      ),
    ),
  );
  const untold = untoldNow ? editsOf(untoldNow) : [];
  // Kept only while the agent has yet to be told, so the same change made
  // again later counts as one.
  const untoldKeys = new Set(untold.map(({ key }) => key));
  if (editsLeftOut.some((key) => !untoldKeys.has(key))) {
    setEditsLeftOut(editsLeftOut.filter((key) => untoldKeys.has(key)));
  }
  // An edit a send finished is not among them until its record is read back.
  if (
    shownMessages.length === messages.length &&
    editsOnTheWay.some((key) => !untoldKeys.has(key))
  ) {
    setEditsOnTheWay(editsOnTheWay.filter((key) => untoldKeys.has(key)));
  }
  const goingAlong = untold.filter(
    ({ key }) => !editsLeftOut.includes(key) && !editsOnTheWay.includes(key),
  );
  const leftOut = untold.filter(({ key }) => editsLeftOut.includes(key));
  /** The edited cards a message leaves out, but those `finished` by sending it. */
  const cardEditsLeftOut = (
    finished: readonly SessionMessageDataPart.EditedMessage[],
  ) =>
    leftOut.flatMap((edit) =>
      edit.kind === "card" &&
      !finished.some(
        ({ card }) => messageCardKey(card) === messageCardKey(edit.card.card),
      )
        ? [edit.card.card]
        : [],
    );
  /**
   * What goes with a message as on screen, with the question up on the card
   * over the box, which the message may answer by a choice's number, and the
   * ticks they took out of the message. With nothing else said, the
   * conversation is what was in view.
   */
  const withCardsOnScreen = (
    viewing: SessionMessageDataPart.ViewContextDataPart | undefined,
  ) => {
    const question = questionDock.questionOnScreen();
    const ticksLeftOut = leftOut.flatMap((edit) =>
      edit.kind === "tick" ? [edit.tick] : [],
    );
    if (question === undefined && ticksLeftOut.length === 0) {
      return viewing;
    }
    return {
      ...(viewing ?? { screen: "conversation" as const }),
      ...(question && { question }),
      ...(ticksLeftOut.length > 0 && { ticksLeftOut }),
    };
  };

  // Shown for the reply the chat rests on: a message on its way takes them
  // away at once.
  const nextSteps =
    draftKey.scope === "chat" &&
    !isWaitingToSettle &&
    !isLookingBack &&
    // One kept open whose message has since gone is no longer an edit.
    !messages.some((message) => message.id === editingMessage)
      ? (nextMessages ?? NO_NEXT_STEPS)
      : NO_NEXT_STEPS;
  // The suggestions the chat opened with, which are drawn as they stand.
  const [openedWith, setOpenedWith] = useState<readonly string[]>();
  if (openedWith === undefined && nextMessages !== undefined) {
    setOpenedWith(nextMessages);
  }
  const firstNextStep = nextSteps[0];
  /**
   * Sends a suggested message as the person's own, or the one a card's
   * button sends for them. The reply in the box is left as it is: the
   * suggestion is a message of its own, and words they had started stay
   * theirs to finish. Returns whether it went out to be sent.
   */
  const sendNextStep = (
    prompt: string,
    {
      from,
      listAnswer,
      messageAction,
      onFailed,
      suggestions,
    }: {
      /** Where its words stand now, which the message comes from. */
      from?: SentFrom | undefined;
      listAnswer?: SessionMessageDataPart.ListAnswerDataPart;
      messageAction?: SessionMessageDataPart.MessageActionDataPart;
      onFailed?: () => void;
      suggestions?: SessionMessageDataPart.SuggestionsDataPart;
    } = {},
  ): boolean => {
    if (!selectedModelURI) {
      toast.info("No model selected", {
        action: { label: "Choose a model", onClick: chooseModel },
      });
      return false;
    }
    // A card's button says what it sends, and leaves another card's form be.
    const finished = messageAction ? [] : cardForms.finishAll();
    setIsFollowingSubmit(true);
    slideToSentRef.current(from);
    const dropPending = showPending(prompt, selectedModelURI, {
      listAnswer,
      messageAction,
    });
    const failed = () => {
      dropPending();
      onFailed?.();
    };
    const layout = layoutContext();
    void sendInOrder(id, (earlier) =>
      Promise.all([sendContext(), earlier, messageCardEditsSaved(id)]).then(
        ([viewing]) =>
          sendMessage({
            cardEditsLeftOut: cardEditsLeftOut(finished),
            id,
            ...(layout ? { layout } : {}),
            ...(listAnswer && { listAnswer }),
            ...(messageAction && { messageAction }),
            modelChoice: sentChoice,
            modelURI: selectedModelURI,
            prompt,
            ...(runOn && { runOn }),
            sessionId: selectedSessionId,
            ...(suggestions && { suggestions }),
            viewing: withCardsOnScreen(viewing),
          }).then(noop, failed),
        (error: unknown) => {
          failed();
          toast.error("Couldn’t send your message", { cause: error });
        },
      ),
    );
    return true;
  };
  /** Sends the suggestion the person pressed, recorded with the ones shown beside it. */
  const pressNextStep = (line: string) => {
    const picked = nextSteps.indexOf(line);
    sendNextStep(line, {
      from: suggestionSpot(contentRef.current, line),
      ...(picked !== -1 && {
        suggestions: { lines: [...nextSteps], picked },
      }),
    });
  };

  // Through the send too, so the turn does not read as finished between its
  // message being stored and its session starting.
  const isTranscriptRunning =
    !isLookingBack &&
    (isAgentRunning ||
      isRunningAgain ||
      isAgentAlive ||
      isFollowingSubmit ||
      shownMessages.length > messages.length);
  // One that never became a message, as when Stop took it back.
  if (pressedCard && !isTranscriptRunning) {
    setPressedCard(undefined);
  }
  const messageCardSends =
    draftKey.scope === "chat" && !isLookingBack && !isArchived
      ? {
          doing: (card: { fence: number; partId: string }) => {
            const key = messageCardKey(card);
            if (!isTranscriptRunning) {
              return undefined;
            }
            const state = cardStatesByKey.get(key);
            if (
              pressedCard?.before.has(key) &&
              pressedCard.before.get(key) === state?.press
            ) {
              return pressedCard.action;
            }
            return state?.state === "sending" || state?.resumes
              ? state.action
              : undefined;
          },
          onFormOpen: cardForms.onFormOpen,
          press: (
            messageAction: SessionMessageDataPart.MessageActionDataPart,
          ) => {
            const sent = sendNextStep(messageAction.action, {
              from: spotInView(
                // A set's own button is under those of its messages.
                [
                  ...(cardsDrawnIn(
                    contentRef.current,
                    messageAction.messages.map(({ card }) => card),
                  )?.querySelectorAll("[data-message-press]") ?? []),
                ].at(-1),
              ),
              messageAction,
              onFailed: () => {
                setPressedCard(undefined);
              },
            });
            if (sent) {
              setPressedCard({
                action: messageAction.action,
                before: new Map(
                  messageAction.messages.map(({ card }) => {
                    const key = messageCardKey(card);
                    return [key, cardStatesByKey.get(key)?.press];
                  }),
                ),
              });
            }
          },
          stateOf: (card: { fence: number; partId: string }) =>
            cardStatesByKey.get(messageCardKey(card)),
        }
      : undefined;

  const cardPresses = (press: StoreId.Message) =>
    pressStateOf(cardStates ?? [], press, isTranscriptRunning);

  const listAnswersHere =
    draftKey.scope === "chat" && !isLookingBack && !isArchived
      ? {
          answerTo: (list: SessionMessageDataPart.ListAnswerDataPart["list"]) =>
            listAnswers.get(listKey(list)),
          send: ({
            answer,
            onFailed,
            prompt,
          }: {
            answer: SessionMessageDataPart.ListAnswerDataPart;
            onFailed: () => void;
            prompt: string;
          }) =>
            sendNextStep(prompt, {
              from: spotInView(
                listDrawnIn(contentRef.current, answer.list)?.querySelector(
                  "[data-list-send]",
                ) ?? undefined,
              ),
              listAnswer: answer,
              onFailed,
            }),
        }
      : undefined;

  /**
   * Sends the files the person chose on a card as their message to the
   * chat's own conversation: no words, the files copied into the chat, and
   * the card named, which the transcript draws as a line saying what was
   * added. Settles once the message is written.
   */
  const sendPicked = ({ files, picked }: PickedSend) =>
    sendInOrder(id, async (earlier) => {
      if (!selectedModelURI) {
        toast.info("No model selected", {
          action: { label: "Choose a model", onClick: chooseModel },
        });
        throw new Error("No model chosen");
      }
      setIsFollowingSubmit(true);
      slideToSentRef.current();
      const layout = layoutContext();
      await earlier;
      await sendMessage({
        files,
        id,
        ...(layout ? { layout } : {}),
        modelChoice: sentChoice,
        modelURI: selectedModelURI,
        picked,
        prompt: "",
      });
    });

  const stop = () => {
    // Stop takes back what the model has not answered (the message that
    // started the turn, before any answer, and those queued behind it) into
    // the box, or beside it when something is typed there: the likeliest
    // reason to stop that early is to change what was just sent. Not while
    // another send is on its way, which says the person moved on.
    const takeBack =
      draftKey.scope === "chat" && !isWaitingToSettle && !isSending;
    stopChat({ id, ...(takeBack && { takeBack }) }, ({ takenBack }) => {
      if (takenBack) {
        giveBack(takenBack);
      }
    });
  };

  /**
   * Undo Send on a queued message: its draft comes back as Stop gives one
   * back. The agent may have read it as the press landed, which leaves it
   * sent.
   */
  const undoSend = (messageId: StoreId.Message) => {
    undoSendMessage({ id, messageId }, ({ sent, takenBack }) => {
      if (takenBack) {
        giveBack(takenBack);
      } else if (sent) {
        toast.info("That message was already sent");
      }
    });
  };

  /** Stop and send on a queued message, which the agent may have read as the press landed. */
  const sendQueued = (messageId: StoreId.Message) => {
    sendQueuedNow(
      { id, messageId },
      {
        onSuccess: ({ sent }) => {
          if (sent) {
            toast.info("That message was already sent");
          }
        },
      },
    );
  };

  const endedEdits = useAtomValue(
    boxChat === undefined ? noEndedEditsAtom : endedEditsAtom(boxChat),
  );
  const giveBackEndedEdits = useEffectEvent(() => {
    const ended = boxChat && takeEndedEdits(boxChat);
    if (ended) {
      giveBackEdit(ended.words);
      if (ended.isSent) {
        toast.info("That message was already sent");
      }
    }
  });
  useEffect(() => {
    if (endedEdits.length > 0) {
      giveBackEndedEdits();
    }
  }, [endedEdits]);

  /**
   * What the messages waiting for the agent to be done offer. Removing one
   * throws its draft away, as it never goes; one that went meanwhile stays
   * sent.
   */
  const whenDoneActions: WhenDoneActions = {
    onEdit: (whenDoneId, prompt) => {
      editWhenDone(
        { id, prompt, whenDone: whenDoneId },
        ({ draftId, sent }) => {
          // Its draft takes the new words, which a Stop gives back.
          if (draftId !== undefined) {
            void applyDraftOps([
              { id: draftId, set: { words: prompt }, type: "update" },
            ]);
          } else if (sent) {
            giveBackEdit(prompt);
            toast.info("That message was already sent");
          }
        },
        () => {
          giveBackEdit(prompt);
        },
      );
    },
    onRemove: (whenDoneId) => {
      removeWhenDone({ id, whenDone: whenDoneId }, ({ draftId, sent }) => {
        if (draftId !== undefined) {
          // Removed with its edit, which nothing gives back.
          setWhenDoneEdits((all) => withKept(all, whenDoneId, undefined));
          void applyDraftOps([
            { id: draftId, type: "release" },
            { id: draftId, type: "remove" },
          ]);
        } else if (sent) {
          toast.info("That message was already sent");
        }
      });
    },
    onSendNow: (whenDoneId) => {
      sendWhenDoneNow({ id, whenDone: whenDoneId });
    },
    onStopAndSend: () => {
      stopAndSend({ id });
    },
  };

  /**
   * Whether the keyboard is in this chat (its side of the tab group has it,
   * and the caret is in the chat or on nothing there) with the caret in no
   * field but the reply box.
   */
  const isKeyboardInChat = (focused: EventTarget | null) => {
    const root = conversationRef.current;
    const place = keyboardPlace();
    if (
      root === null ||
      place === null ||
      !(root.contains(place) || place.contains(root))
    ) {
      return false;
    }
    return (
      !isTypingTarget(focused) ||
      (focused instanceof Element &&
        composerRef.current?.contains(focused) === true &&
        focused.closest(".prompt-editor") !== null)
    );
  };

  // Escape is Stop while the keyboard is in this chat: its side of the tab
  // group has the keyboard, and the caret is in the chat or on nothing
  // there. The box answers its own Escape (`onEscape`), ahead of the
  // editor's, which takes it to select what holds the caret. Whatever takes
  // Escape first keeps it: a menu, popover or dialog up as the press began,
  // a field, a handler that prevented it. A page's own Escape never comes
  // here, since a page is drawn by a guest of its own.
  const stopOnEscape = useEffectEvent(
    (event: KeyboardEvent, wasLayerUp: boolean) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        wasLayerUp ||
        !isKeyboardInChat(event.target) ||
        isTypingTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      stop();
    },
  );
  useEffect(() => {
    if (!isChatRunning) {
      return;
    }
    // Read before any layer's own listener closes it on the same press.
    let wasLayerUp = false;
    const onPress = () => {
      wasLayerUp = isLayerUp();
    };
    const onEscape = (event: KeyboardEvent) => {
      stopOnEscape(event, wasLayerUp);
    };
    window.addEventListener("keydown", onPress, { capture: true });
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("keydown", onPress, { capture: true });
      window.removeEventListener("keydown", onEscape);
    };
  }, [isChatRunning]);

  // The command key with Enter sends the first suggestion while the box is
  // empty and the keyboard is in this chat. The box answers its own press
  // (`onCommandEnterWhenEmpty`); this answers one with the caret on nothing
  // that types, as Escape's Stop does. The keys show beside the suggestion
  // only while the press would send it.
  const [isNextStepChordHere, setIsNextStepChordHere] = useState(false);
  const readNextStepChordHere = useEffectEvent(() => {
    setIsNextStepChordHere(isKeyboardInChat(document.activeElement));
  });
  const sendNextStepOnChord = useEffectEvent(
    (event: KeyboardEvent, wasLayerUp: boolean) => {
      if (
        event.key !== "Enter" ||
        !commandKeyHeld(event) ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented ||
        event.altKey ||
        event.shiftKey ||
        wasLayerUp ||
        firstNextStep === undefined ||
        !isBoxEmpty ||
        isTypingTarget(event.target) ||
        !isKeyboardInChat(event.target)
      ) {
        return;
      }
      event.preventDefault();
      pressNextStep(firstNextStep);
    },
  );
  const hasNextStep = firstNextStep !== undefined;
  useEffect(() => {
    if (!hasNextStep) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- reads where the keyboard is from the DOM, as the observer below does on each change
    readNextStepChordHere();
    let frame = 0;
    // A press moves the keyboard's place once the press is through.
    const readNextFrame = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        readNextStepChordHere();
      });
    };
    const sides = new MutationObserver(readNextFrame);
    const group = conversationRef.current?.closest("[data-group-sides]");
    if (group) {
      sides.observe(group, {
        attributeFilter: ["data-keyboard"],
        subtree: true,
      });
    }
    let wasLayerUp = false;
    const onPress = () => {
      wasLayerUp = isLayerUp();
    };
    const onChord = (event: KeyboardEvent) => {
      sendNextStepOnChord(event, wasLayerUp);
    };
    document.addEventListener("focusin", readNextFrame);
    document.addEventListener("focusout", readNextFrame);
    window.addEventListener("pointerdown", readNextFrame, { capture: true });
    window.addEventListener("keydown", onPress, { capture: true });
    window.addEventListener("keydown", onChord);
    return () => {
      cancelAnimationFrame(frame);
      sides.disconnect();
      document.removeEventListener("focusin", readNextFrame);
      document.removeEventListener("focusout", readNextFrame);
      window.removeEventListener("pointerdown", readNextFrame, {
        capture: true,
      });
      window.removeEventListener("keydown", onPress, { capture: true });
      window.removeEventListener("keydown", onChord);
    };
  }, [hasNextStep]);

  // Another computer is sent the words and files alone.
  const showsGoingAlong =
    draftKey.scope === "chat" &&
    !isLookingBack &&
    sendsOn === undefined &&
    goingAlong.length > 0;
  // While the agent works, an empty box offers Stop.
  const sendsEditsAlone =
    showsGoingAlong && !isChatRunning && questionDock.docked.length === 0;
  const promptInput = (
    <PromptInput
      goingAlong={
        showsGoingAlong && (
          <EditsGoingAlong
            edits={goingAlong}
            onLeaveOut={() => {
              setEditsLeftOut((now) => [
                ...now,
                ...goingAlong.map(({ key }) => key),
              ]);
              focusBox();
            }}
          />
        )
      }
      wordsWhenEmpty={sendsEditsAlone ? "Use my edits" : undefined}
      attachmentsLead={
        <>
          {asks?.pills}
          {replyLinks && (
            <DraftLinkChips
              draftId={replyLinks.draftId}
              links={replyLinks.links}
            />
          )}
        </>
      }
      autoFocus={takesCaret}
      besidePlus={
        draftKey.scope === "chat" && (
          <ComputerPicker
            choice={computerChoice}
            disabled={isChatRunning && computerMove === undefined}
            move={computerMove}
            onReturnFocus={focusBox}
          />
        )
      }
      // `/project` opens the project picker in the head over the chat.
      commands={
        tabId === undefined
          ? undefined
          : [
              projectCommand(() => {
                askChatHead(tabId, "project");
              }),
            ]
      }
      // The box shares a column with the conversation, so it gives way to
      // it sooner than a box on a page of its own: a handful of lines, then
      // the words scroll.
      autoResizeMaxHeight={CONVERSATION_COMPOSER_MAX_HEIGHT}
      // Under a question, answered in its card, the box waits as one line, and
      // so it does in a scheduled chat, worked from the bar over it.
      folds={
        hasScheduleBar
          ? "until-used"
          : questionDock.docked.length > 0
            ? "without-keyboard"
            : undefined
      }
      keyboardHome
      className="relative z-10"
      draftFor={staging.draftId}
      draftKey={draftKey}
      hasAttachmentsLead={
        asks?.pills != null || draftLinksOf(replyDraft).length > 0
      }
      hasMadeImage={messages.some((message) => message.parts.some(madeImage))}
      id={id}
      isLoading={isSending}
      lead={composerLead}
      modelChoice={modelChoice}
      modelElsewhere={
        sendsOn !== undefined && draftKey.scope === "chat"
          ? modelPickerThere.pickerProps
          : undefined
      }
      modelURI={selectedModelURI}
      note={note}
      offer={
        draftKey.scope === "chat" &&
        !isLookingBack && (
          <NotificationsOffer
            chatId={draftKey.chatId}
            isAgentRunning={isAgentRunning}
            isQuestionUp={questionDock.docked.length > 0}
            messages={messages}
            replyId={replyDraft?.id}
          />
        )
      }
      onChatDropped={
        draftKey.scope === "chat"
          ? (chat) => {
              const replyId = staging.draftId();
              if (replyId !== undefined) {
                updateDraft({
                  id: replyId,
                  update: (current) => withChatAttached(current, chat),
                });
              }
            }
          : undefined
      }
      onDictatingChange={setComposerDictating}
      onItemRemoved={staging.removeItem}
      onItemsChange={staging.keepItems}
      onModelChange={pickModel}
      onModelChoiceChange={pickModelChoice}
      onShowQuote={(words) => {
        void quoteSelectionRef.current?.show(words);
      }}
      onWordsChange={(words) => {
        setQuoted(JSON.stringify(quotesOf(words)));
      }}
      // Stop reaches the chat's own turn and every task it started, so it is
      // offered while any of them is working.
      // and while its turn runs on another computer, which it stops there.
      {...((isChatRunning || isRunningElsewhere) && {
        onEscape: stop,
        onStop: stop,
      })}
      onUpFromEmpty={() => {
        messageKeysRef.current?.enterFromBox();
      }}
      onSubmit={(sending) => {
        const {
          files,
          folders,
          interrupt,
          modelChoice: chosen,
          modelURI,
          prompt,
          whenDone: sendsWhenDone,
          words,
        } = sending;
        const copied = staging.filesOf(files);
        // The composer empties on submit rather than on the reply, so a send the
        // workspace rejects has to hand the prompt and its attachments back --
        // nothing else holds them, and a toast the user cannot act on is worse
        // than no send at all.
        const draft = promptInputRef.current?.snapshot();
        // The reply in the box is claimed for the send: from here it is the
        // message on its way rather than a reply waiting, and what is typed
        // while it is in flight starts a reply of its own.
        const outgoing =
          draftKey.scope === "chat"
            ? beginReplySend({ chatId: draftKey.chatId, words })
            : undefined;
        const failed = () => {
          if (outgoing && draftKey.scope === "chat") {
            failReplySend({
              chatId: draftKey.chatId,
              draftId: outgoing.draftId,
            });
          }
        };
        const sentFrom = sentSpots(composerRef.current);
        promptInputRef.current?.clear();
        setShownVersion(undefined);
        // Submitting is a request to watch what happens next. The message's turn
        // is a scroll anchor, so the scroller brings it to the top of the window
        // from wherever the reader had scrolled, and the reply grows into the
        // room reserved below it. Following is armed for a reply that outgrows
        // that room. A message sent to go when the agent is done waits at the
        // chat's end unwritten, which the chat's activity draws, so there is
        // nothing of it to draw yet nor any reply to follow.
        if (!sendsWhenDone) {
          setIsFollowingSubmit(true);
          slideToSentRef.current(sentFrom);
        }
        const marked = asks?.read();
        const links = outgoing === undefined ? [] : (replyLinks?.links ?? []);
        // Drawn before what goes with it is read: reading a page can take a
        // moment, and the send is only stored once that is in.
        const dropPending = sendsWhenDone
          ? () => undefined
          : showPending(prompt, modelURI, { items: draft?.items });
        const layout = layoutContext();
        const finished = cardForms.finishAll();
        const sentEdits = [
          ...goingAlong,
          ...editsOf({ cards: finished, ticks: [] }),
        ].map(({ key }) => key);
        setEditsOnTheWay((now) => [...now, ...sentEdits]);
        const giveBackUnsent = () => {
          setEditsOnTheWay((now) =>
            now.filter((key) => !sentEdits.includes(key)),
          );
          dropPending();
          failed();
          if (draft) {
            promptInputRef.current?.restore(draft);
          }
        };
        // The message names the draft it came from, so the draft names the
        // chat on disk before the message is written: a launch after a crash
        // finds the message by the chat its draft names.
        void sendInOrder(id, (earlier) =>
          Promise.all([
            sendContext(),
            marked,
            outgoing?.sentElsewhere,
            copied,
            outgoing && staging.whenRemoved(outgoing.draftId),
            earlier,
            messageCardEditsSaved(id),
          ]).then(
            ([viewing, asksSent, sentElsewhere, filesSent]) => {
              if (outgoing && sentElsewhere && draftKey.scope === "chat") {
                dropPending();
                // The other device sent what it had of the reply: anything
                // more the reply had here is put back.
                const items = unsentItems(draft?.items ?? [], sentElsewhere);
                const kept = keepUnsentReply({
                  attached: items.flatMap(attachmentOf),
                  chatId: draftKey.chatId,
                  reply: outgoing.reply,
                  sent: sentElsewhere,
                });
                if (kept?.inBox) {
                  promptInputRef.current?.restore({
                    items: [],
                    prompt: kept.draft.words,
                  });
                }
                promptInputRef.current?.mergeItems({
                  // A reply kept beside the box has its files with it.
                  added:
                    kept?.inBox === false
                      ? items.filter((item) => !("path" in item))
                      : items,
                  gone: [],
                });
                toast.info("Draft sent from another device");
                return undefined;
              }
              return sendMessage({
                cardEditsLeftOut: cardEditsLeftOut(finished),
                ...(asksSent ? { asks: asksSent } : {}),
                files: filesSent,
                folders,
                ...(outgoing ? { fromDraft: outgoing.draftId } : {}),
                id,
                ...(interrupt && { interrupt }),
                ...(sendsWhenDone && { whenDone: sendsWhenDone }),
                ...(runOn && { runOn }),
                ...(layout ? { layout } : {}),
                modelChoice: chosen ?? null,
                modelURI,
                prompt,
                sessionId: selectedSessionId,
                ...(nextSteps.length > 0 && {
                  suggestions: { lines: [...nextSteps] },
                }),
                viewing: withDraftLinks(withCardsOnScreen(viewing), links, {
                  chatTitle: (chat) => shell?.chatTitles.get(chat),
                  screen: "conversation",
                }),
              }).then(noop, giveBackUnsent);
            },
            (error: unknown) => {
              giveBackUnsent();
              toast.error("Couldn’t send your message", { cause: error });
            },
          ),
        );
      }}
      canSendNow={isAgentRunning}
      onCommandEnterWhenEmpty={
        firstNextStep === undefined
          ? undefined
          : () => {
              pressNextStep(firstNextStep);
            }
      }
      onEmptyChange={setIsBoxEmpty}
      // A question card above the box is answered there or by a reply here.
      placeholder={
        questionDock.docked.length > 0
          ? "Or reply here"
          : sendsEditsAlone
            ? "Add a note, or just send"
            : hasScheduleBar
              ? "Ask a question or change the schedule"
              : `Talk to ${APP_NAME}`
      }
      places={places}
      ref={attachPromptInput}
      selectedSessionId={selectedSessionId}
    />
  );

  // Built apart from the tree below, each its own memo for the compiler: a
  // new object every turn of the feed would redraw every turn reading it, and
  // the set inline in the tree keeps the compiler from memoizing any of it.
  const nextStepsShown = {
    isBoxEmpty,
    isChordHere: isNextStepChordHere,
    isStill: nextSteps === openedWith,
    lines: nextSteps,
    onSend: pressNextStep,
  };
  const stopped =
    isStopped && !isLookingBack && !isRunningElsewhere
      ? {
          onSendFeedback: sendStopFeedback,
          personFiles: messagesQuery.data?.personFiles,
        }
      : undefined;
  const loadedIds = new Set(shownMessages.map((message) => message.id));
  const isReading = usePlayerRoom({
    chatId: id,
    contentRef,
    isBelowFind: isFindOpen,
  });

  // The composer is a plain flex sibling below the scroller: normal flow
  // reserves its height (no measuring), and the scroll viewport holds only the
  // transcript, so the scroller's "at the bottom" math stays exact. A soft
  // gradient overlay at the scroll frame's bottom edge eases the transcript into
  // the composer; pb-8 keeps the last turn's text clear of the fade band.
  //
  // autoScroll while a session of the chat is alive, while a just-submitted prompt is
  // waiting for one, and through the moment a turn takes to settle: past that,
  // on a transcript nothing is arriving into, follow-bottom has only the
  // reader's own clicks left to read as output. What it would misread there is
  // narrowed by `TranscriptScrollContext`, which the controls that open
  // something call first -- so the window can stay open long enough for the end
  // of a turn to land. Alive rather than running, so a turn paused for approval
  // still follows.
  return (
    <ComposerDraftContext value={draftKey}>
      <LiveTranscriptSurface chat={id}>
        <MessageScrollerProvider
          // Never while the find is up, which puts the reader on a match.
          autoScroll={isFollowingOutput && !isFindOpen}
          kept={keptTranscript}
          key={selectedSessionId}
          scrollPreviousItemPeek={TRANSCRIPT_PREVIOUS_TURN_PEEK}
        >
          {/* The session is part of the signal: arriving in a conversation puts
        you at its live edge, or where you left off above it, the way opening
        one does, and switching chats is arriving. Without it the transcript
        kept whatever offset the previous chat happened to leave behind. The
        messages landing is the other part: they are read after the
        conversation mounts, and the end of a spinner is not the end of the
        chat. */}
          <MessageKeys
            contentRef={contentRef}
            onLeave={() => {
              promptInputRef.current?.focus();
            }}
            ref={messageKeysRef}
          />
          <ScrollToEndBridge
            signal={`${selectedSessionId}:${isLoadingMessages ? "loading" : "loaded"}`}
          />
          <div
            className="@container/chat-pane relative flex h-full min-h-0 flex-col"
            data-find-surface
            ref={conversationRef}
          >
            {isCardOn && (
              <ChatCard chatId={id} key={id} onBesideChange={setCardBeside} />
            )}
            <MessageScroller
              className="min-h-0 flex-1"
              {...{ [FOLLOWS_SLIDE]: COLUMN_MAX_PX }}
            >
              {/* Named so a block inside a message can measure the pane rather
              than the column it sits in, and `--transcript-room` declared one
              level in, where `100cqi` resolves against that container. A wide
              Markdown table is the only reader today. */}
              <MessageScrollerViewport
                className="@container/transcript"
                data-transcript
                onCopy={copyTranscriptSelection}
                style={isCardBeside ? CARD_ROOM : undefined}
              >
                <MessageScrollerContent
                  className={cn(
                    // Positioned for the ring the arrow keys draw (`MessageKeys`).
                    "relative mx-auto w-full max-w-3xl p-4 pb-8 [--transcript-room:100cqi]",
                    // Room for the find card over the top of the transcript,
                    // so the chat's first lines can be read below it.
                    isFindOpen && "pt-15",
                    // And for the player of the reply being read aloud, which
                    // stands below the find card.
                    isReading &&
                      (isFindOpen
                        ? "pt-28"
                        : "pt-15 @max-3xl/chat-pane:[[data-chat-card]~*_&]:pt-25"),
                  )}
                  ref={contentRef}
                  style={{
                    gap: TURN_GAP,
                    ...(isCardBeside && CARD_TABLE_ROOM),
                  }}
                >
                  {isLoadingMessages && unsettledHere.length === 0 ? (
                    <ChatLoading />
                  ) : messageError ? (
                    <Alert className="mt-4" variant="warning">
                      <AlertTitle>Couldn’t load the messages</AlertTitle>
                      <AlertDescription className="flex flex-col gap-4">
                        <DeveloperCause cause={messageError} />
                        <div className="flex gap-2">
                          <Button onClick={() => refetch()}>Try again</Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  ) : !isAgentRunning && shownMessages.length === 0 ? (
                    <NoMessages />
                  ) : (
                    <>
                      <SendingFilesContext value={sendingFiles}>
                        <NextStepsContext value={nextStepsShown}>
                          <StoppedContext value={stopped}>
                            <FoldsOpenedByFind value={foldsOpenedByFind}>
                              <MessageEditingContext value={messageEditing}>
                                <ListAnswersContext value={listAnswersHere}>
                                  <CardPressesContext value={cardPresses}>
                                    <MessageCardSendsContext
                                      value={messageCardSends}
                                    >
                                      <TranscriptStream
                                        chatEnd={
                                          isLookingBack
                                            ? undefined
                                            : { isWaiting }
                                        }
                                        chatId={chatId}
                                        elsewhere={
                                          turnElsewhere && !isLookingBack
                                            ? {
                                                line: (
                                                  <TurnElsewhereLine
                                                    asleep={isElsewhereAsleep}
                                                    menu={
                                                      computerMove && (
                                                        <ComputerMenu
                                                          choice={
                                                            computerChoice
                                                          }
                                                          move={computerMove}
                                                          on={computerMove.from}
                                                          onReturnFocus={
                                                            focusBox
                                                          }
                                                        />
                                                      )
                                                    }
                                                    name={elsewhereName}
                                                    onStartNow={
                                                      isStartingNow
                                                        ? undefined
                                                        : () => {
                                                            startMovedTurn({
                                                              id: chatId,
                                                            });
                                                          }
                                                    }
                                                    turn={turnElsewhere}
                                                  />
                                                ),
                                                ...(turnElsewhere.status ===
                                                  "waiting" &&
                                                  turnElsewhere.movedFrom ===
                                                    undefined && {
                                                    waiting:
                                                      turnElsewhere.message,
                                                  }),
                                              }
                                            : undefined
                                        }
                                        hasOlder={
                                          messagesQuery.data?.hasOlder ?? false
                                        }
                                        isAccountNoted={
                                          note?.isAboutInstrument === true
                                        }
                                        isCutOffInBar={isCutOffInBar}
                                        isLoadingOlder={
                                          messagesQuery.isLoadingOlder
                                        }
                                        isForHere={
                                          sendsOn === undefined &&
                                          turnElsewhere === undefined
                                        }
                                        isRunning={isTranscriptRunning}
                                        turnKeys={turnKeys}
                                        keptOpen={keptTranscript.open}
                                        messages={transcriptMessages}
                                        olderTurns={
                                          messagesQuery.data?.olderTurns
                                        }
                                        onBranch={handleBranch}
                                        // An archived chat has no reply box, so no picker.
                                        onChooseModel={
                                          isArchived ? undefined : chooseModel
                                        }
                                        onLoadOlder={messagesQuery.loadOlder}
                                        slideToSentRef={slideToSentRef}
                                        personFiles={
                                          messagesQuery.data?.personFiles
                                        }
                                        sessionId={selectedSessionId}
                                        onContinue={
                                          isLookingBack
                                            ? undefined
                                            : handleContinue
                                        }
                                        onModelChange={(modelURI) => {
                                          setSelectedModelURI(modelURI);
                                          saveDefaultModel({ modelURI });
                                          handleRunAgain(modelURI);
                                        }}
                                        onRetry={handleRetry}
                                        // A run the app closed on goes on from the
                                        // bar's Continue.
                                        onRunAgain={
                                          isLookingBack || isCutOffInBar
                                            ? undefined
                                            : (options) => {
                                                handleRunAgain(
                                                  undefined,
                                                  options,
                                                );
                                              }
                                        }
                                        onSendQueued={
                                          draftKey.scope === "chat" &&
                                          !isLookingBack
                                            ? sendQueued
                                            : undefined
                                        }
                                        onUndoSend={
                                          draftKey.scope === "chat" &&
                                          !isLookingBack
                                            ? undoSend
                                            : undefined
                                        }
                                        {...(!isLookingBack && {
                                          whenDone: {
                                            actions: whenDoneActions,
                                            messages: whenDone,
                                          },
                                        })}
                                      />
                                    </MessageCardSendsContext>
                                  </CardPressesContext>
                                </ListAnswersContext>
                              </MessageEditingContext>
                            </FoldsOpenedByFind>
                          </StoppedContext>
                        </NextStepsContext>
                      </SendingFilesContext>
                      {roomWait && !isLookingBack && (
                        <RoomWaitNotice drive={roomWait.drive} />
                      )}
                      {!isChatAlive && !isAgentAlive && !isLookingBack && (
                        <LeftOpenLine chatId={chatId} />
                      )}
                    </>
                  )}
                </MessageScrollerContent>
                <MessageScrollerFoot>
                  {/* Fade the transcript into the composer with a background
                  gradient rather than a viewport mask, so the scrollbar stays
                  crisp. The column is centered and padded, so its text stays
                  fully within the fade. */}
                  {/* Under words alone the foot stands right below them, where the
                  fade would lie over them as they come up from the box. */}
                  {sentFirst === undefined && (
                    <div className="absolute inset-x-0 bottom-0 h-6 bg-linear-to-t from-background to-transparent" />
                  )}
                  <div className="absolute inset-x-0 bottom-4 flex justify-center">
                    <JumpToLatest
                      badge={badge ?? undefined}
                      busy={isAgentRunning}
                      kept={keptTranscript}
                      newestReply={messagesQuery.data && newestReply(messages)}
                    />
                  </div>
                </MessageScrollerFoot>
              </MessageScrollerViewport>

              <TranscriptTopFade />
              <ReplyPlayer
                chatId={id}
                isBelowFind={isFindOpen}
                style={isCardBeside ? CARD_ROOM : undefined}
              />

              {!isArchived && (
                <QuoteSelection
                  onQuote={(words) => {
                    promptInputRef.current?.appendQuote(words);
                  }}
                  quoted={quoted}
                  ref={quoteSelectionRef}
                  rootRef={contentRef}
                />
              )}

              <ReplyJump
                contentRef={contentRef}
                loadOlderThrough={messagesQuery.loadOlderThrough}
                loadOlderToPart={messagesQuery.loadOlderToPart}
              />

              <ChatFind
                chatId={id}
                contentRef={contentRef}
                hasOlder={messagesQuery.data?.hasOlder ?? false}
                loadOlderThrough={messagesQuery.loadOlderThrough}
                loadedIds={loadedIds}
                onClose={() => {
                  promptInputRef.current?.focus();
                }}
                onFoldsToOpen={openFoldsForFind}
                onOpenChange={setFindOpen}
                open={isFindOpen}
                sessionId={selectedSessionId}
                surfaceRef={conversationRef}
              />
            </MessageScroller>

            {/* isolate: keep the prompt input's z-10 contained to the composer. */}
            <div
              style={isCardBeside ? CARD_ROOM : undefined}
              {...{ [FOLLOWS_SLIDE]: COLUMN_MAX_PX }}
            >
              <div
                className="isolate mx-auto w-full max-w-3xl px-3 pb-3"
                data-composer-column=""
                ref={composerRef}
              >
                {/* Inside the column rather than above it, so it is exactly as wide
              as the composer it belongs to. */}
                <PermissionAsksFoot
                  chatId={id}
                  sendMessage={sendNextStep}
                  sendPicked={sendPicked}
                />
                <QuestionDock
                  dock={questionDock}
                  onAnswer={cardForms.finishAll}
                />
                {!isLookingBack && (
                  <ScheduleBar
                    bar={scheduleBar}
                    chatId={id}
                    hasQuestion={questionDock.docked.length > 0}
                    isWorking={isChatRunning || isRunningElsewhere}
                    onStop={stop}
                  />
                )}
                {isArchived ? (
                  <ArchivedFoot chatId={id} />
                ) : (
                  <>
                    <ProjectOffer chatId={id} />
                    {draftKey.scope === "chat" && (
                      <RepliesWaiting
                        chatId={draftKey.chatId}
                        disabled={composerDictating}
                        onSwapIn={swapInReply}
                      />
                    )}
                    <UnsentAskNote draftId={replyDraft?.id} />
                    {promptInput}
                  </>
                )}
              </div>
            </div>
          </div>
        </MessageScrollerProvider>
      </LiveTranscriptSurface>
    </ComposerDraftContext>
  );
}

/**
 * Change model on a failed reply opens the reply box's picker. While the box
 * is away, the picker opens as soon as it is back.
 *
 * A hook of its own, so the compiler takes what it returns as fixed: a
 * function that reaches into a ref, handed to a toast from inside the
 * component, would keep every handler that does so from being memoized.
 */
function useModelPickerOpener(inputRef: RefObject<PromptInputRef | null>) {
  const wanted = useRef(false);
  return {
    attach: (input: PromptInputRef | null) => {
      inputRef.current = input;
      if (input && wanted.current) {
        wanted.current = false;
        input.openModelPicker();
      }
    },
    choose: () => {
      if (inputRef.current) {
        inputRef.current.openModelPicker();
      } else {
        wanted.current = true;
      }
    },
  };
}

/**
 * Stands in the composer's place while the chat is archived, so a message
 * goes to it only once the person brings it back.
 */
function ArchivedFoot({ chatId }: { chatId: ChatId }) {
  const queryClient = useQueryClient();
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-card py-2.5 pr-2.5 pl-4 text-sm text-muted-foreground">
      This chat is archived.
      <Button
        onClick={() => {
          setArchived(queryClient, { id: chatId }, false);
        }}
        size="sm"
      >
        Unarchive
      </Button>
    </div>
  );
}

function NoMessages() {
  return (
    <div className="mt-8 text-center text-muted-foreground/50">
      No messages yet
    </div>
  );
}

// The conversation, wired to the scroller it is drawn in: what a bubble opens
// (a long table, a code block) hands following the end back through it.
function TranscriptStream({
  slideToSentRef,
  ...props
}: ComponentProps<typeof Transcript> & {
  /** What a send calls, so the move to its message animates. */
  slideToSentRef: RefObject<ReturnType<typeof useMessageScroller>["armSlide"]>;
}) {
  const { armSlide, releaseAutoScroll } = useMessageScroller();
  useLayoutEffect(() => {
    slideToSentRef.current = armSlide;
    return () => {
      slideToSentRef.current = noop;
    };
  }, [armSlide, slideToSentRef]);

  return (
    <TranscriptScrollContext value={releaseAutoScroll}>
      <Transcript {...props} />
    </TranscriptScrollContext>
  );
}

/** Whether a part is an image made, by the image tool or by a script. */
function madeImage(part: TranscriptPart) {
  return (
    (part.type === "step" && (part.imageModels?.length ?? 0) > 0) ||
    (part.type === "data-stepFacts" && (part.data.imageModels?.length ?? 0) > 0)
  );
}

/**
 * The button to the end, with the chat's dot in its edge: for a question the
 * chat waits on, a reply that stopped short, or a reply that landed since the
 * reader was last there.
 * It spins while the chat works or one of its tasks does, whose card or line
 * is at the end.
 */
function JumpToLatest({
  badge,
  busy,
  kept,
  newestReply: newest,
}: {
  badge: ChatBadge | undefined;
  busy: boolean;
  kept: KeptTranscript;
  newestReply: NewestReply;
}) {
  const isTaskWorking = useRunningWork().some((item) => item.kind === "task");
  const scrollable = useMessageScrollerScrollable();
  const hasUnseen = useHasUnseenReply({
    isAtEnd: !scrollable.end,
    kept,
    newest,
  });
  return (
    <MessageScrollerButton
      busy={busy || isTaskWorking}
      // A slide counts as room left to scroll while it runs.
      className="pointer-events-auto group-data-sliding/message-scroller:opacity-0"
      dot={badge ?? (hasUnseen ? "unread" : undefined)}
    />
  );
}

// The bottom fade's counterpart at the scroll frame's top edge, softening the
// transcript into the toolbar. Unlike the bottom, it only shows when there is
// content scrolled above: at rest the first turn should read at full strength.
function TranscriptTopFade() {
  const scrollable = useMessageScrollerScrollable();

  return (
    <div
      className={cn(
        "pointer-events-none absolute top-0 right-3 left-0 h-6 bg-linear-to-b from-background to-transparent transition-opacity duration-150",
        scrollable.start ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
