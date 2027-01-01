import { CancelButton } from "@/client/components/ui/answer-buttons";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
import { ButtonGroup } from "@/client/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Spinner } from "@/client/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import {
  useGesturesFor,
  useOpenGestures,
} from "@/client/hooks/use-open-target";
import { InlineLink, SiteIcon } from "@/client/components/inline-link";
import { formatAbsoluteTime } from "@/client/lib/relative-time";
import { toast } from "@/client/lib/toast";
import { useTimedFlag } from "@/client/hooks/use-timed-flag";
import { ArrivingWords } from "@/client/components/arriving-words";
import { CARRY_EASING, CARRY_MS } from "@/client/lib/carry";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  ChatIdSchema,
  isAgentSendable,
  isSendablePrompt,
  MESSAGE_FENCE,
  type MessageDraft,
  type MessageKind,
  type SessionMessageDataPart,
  messageActionsOf,
  messageCopiesIn,
  messageDoneAt,
  messageFenceOf,
  type MessageSet,
  messageSetsIn,
  messageStretches,
  parseMessage,
  promptFenceOf,
  promptSentAt,
  withAddressesWrittenOut,
} from "@instrument-org/workspace/client";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { CopyCheckIcon } from "@/client/components/icons/two-state-icons";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { EyeIcon } from "@phosphor-icons/react/Eye";
import { EyeSlashIcon } from "@phosphor-icons/react/EyeSlash";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { ExportIcon } from "@phosphor-icons/react/Export";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { z } from "zod";

import {
  useEditMessageCard,
  useMessageCardEdits,
} from "@/client/hooks/use-message-card-edits";
import { useAtomValue } from "jotai";
import { useKeptById } from "@/client/lib/kept-by-id";
import { keptAtom } from "@/client/lib/kept-state";

import { ChatBox, ChatBoxActions, ChatBoxIcon } from "./chat-box";
import { MarkdownChatContext } from "./markdown-chat-context";
import {
  alternativesOf,
  doneWords,
  isSameMessage,
  messageCardKey,
  MessageCardSendsContext,
  type MessageWords,
  sentTime,
} from "./message-card-sends";
import {
  blanksIn,
  blankStretches,
  useBlankStop,
  WithBlanks,
} from "./message-blanks";
import {
  AccountName,
  LineHead,
  MailRow,
  NamesAndAddresses,
  PartCopyButton,
} from "./message-card-rows";
import { messageKindOf, pluralOf } from "./message-kind";
import {
  type EditStretch,
  findMessageEdit,
  type MessageEdit,
} from "./reply-blocks/message-edits";
import { ReplyPartContext } from "./reply-part-context";
import {
  MessageEditSourcesContext,
  RevisedMessagesContext,
  revisedMessageKey,
} from "./transcript/message-edit-sources";
import { AppIcon } from "./window/app-icon";
import { appNamed, useAppsBySlug } from "./window/apps-by-slug";
import { chatListed } from "./window/chat-list-query";
import { useListedChat } from "./window/chat-tab-menu";
import { projectColor } from "./window/project-colors";
import { projectTint } from "./window/project-tint";
import { useProjectsById } from "./window/projects-by-id";
import { chatHref } from "@/shared/window/window-href";

/**
 * The ways out of a message: Copy takes the whole, and on macOS Share hands
 * its body to the system's share menu.
 *
 * Any card but a prompt in a chat's own reply has the buttons the agent named
 * (`messageActionsOf`): the first filled, the rest in its menu above Share,
 * each asking the chat's agent to do what it says; with none, Copy is the
 * filled one. The pressed one spins while that turn runs, and once the agent
 * marks the card done it says what came of it, with what was made a click away
 * where it has an address and the button for the step left, where the mark
 * names one; a turn that ends without the mark leaves the
 * buttons to press again.
 */
function MessageActions({
  cardRef,
  editButton,
  fence,
  getMessage,
  isDisabled = false,
  isRow = false,
  kind,
}: {
  /** The card, whose blanks a press goes to first. */
  cardRef: RefObject<HTMLDivElement | null>;
  /** Edit, where the card can be edited, set after any status line. */
  editButton?: ReactNode;
  /** The card's place among its reply's message fences, where Send asks the agent. */
  fence: number | undefined;
  getMessage: () => MessageDraft;
  /** Whether the agent is on another version of it, so its buttons wait. */
  isDisabled?: boolean;
  /** Whether the message is one of a set, whose own filled button is for them all. */
  isRow?: boolean;
  kind: MessageKind;
}) {
  const share = useMutation(rpcClient.utils.shareText.mutationOptions());
  const part = useContext(ReplyPartContext);
  const sends = useContext(MessageCardSendsContext);
  const canShare = isMacOS();
  const blanks = useBlankStop(cardRef);

  const shareIt = () => {
    share.mutate({ text: getMessage().body });
  };

  const message = getMessage();
  if (!part || !sends || fence === undefined) {
    return (
      <CardButtons isRow={isRow}>
        <CopyWholeButton getMessage={getMessage} />
        {canShare && (
          <Button onClick={shareIt} size="compact" variant="brand">
            <ExportIcon />
            Share
          </Button>
        )}
      </CardButtons>
    );
  }

  const shareRow = canShare ? (
    <DropdownMenuItem onSelect={shareIt}>
      <ExportIcon className="size-4" />
      Share…
    </DropdownMenuItem>
  ) : undefined;
  const done = messageDoneAt(part.metadata, fence);
  const card = {
    fence,
    messageId: part.metadata.messageId,
    partId: part.metadata.id,
  };
  const doing = sends.doing(card);
  const press = (action: string) => {
    const pressed = pressedMessage(message, card, done);
    if (pressed) {
      sends.press({ action, messages: [pressed] });
    }
  };
  if (done) {
    const { link, next } = done;
    return (
      <CardButtons
        isRow={isRow}
        start={<DoneAs as={done.as} at={new Date(done.at)} />}
      >
        <CopyWholeButton getMessage={getMessage} isIcon={isRow} />
        {link && <SentLinkButton kind={kind} link={link} />}
        {next && (
          <ActionButtons
            actions={[next]}
            // The press that led here can still be finishing its turn.
            doing={doing === next ? doing : undefined}
            isDisabled={isDisabled}
            onPress={press}
            variant={isRow ? "secondary" : "brand"}
          />
        )}
      </CardButtons>
    );
  }

  const actions = messageActionsOf(message);
  if (actions.length === 0 && doing === undefined) {
    return (
      <CardButtons isRow={isRow}>
        {editButton}
        <CopyWholeButton
          getMessage={getMessage}
          isIcon={isRow}
          variant={isRow ? "secondary" : "brand"}
        />
      </CardButtons>
    );
  }
  const blanksLeft = blanks.hasStopped
    ? blanksIn(message.to, message.subject, message.body)
    : 0;
  return (
    <CardButtons
      isRow={isRow}
      start={
        blanksLeft > 0 ? (
          <span className="text-[13px] text-muted-foreground">
            {blanksLeft === 1
              ? "1 blank left"
              : `${String(blanksLeft)} blanks left`}
          </span>
        ) : undefined
      }
    >
      {editButton}
      <CopyWholeButton getMessage={getMessage} isIcon={isRow} />
      <ActionButtons
        actions={actions}
        // A set's own button names what it does for them all.
        doing={
          isRow && doing !== undefined && !actions.includes(doing)
            ? (actions[0] ?? doing)
            : doing
        }
        isDisabled={isDisabled}
        onPress={press}
        stopsAtBlank={blanks.stop}
        variant={isRow ? "secondary" : "brand"}
        shareRow={shareRow}
      />
    </CardButtons>
  );
}

/**
 * Closes a card down onto the line it folds to, from the height it had, when
 * `applies`; one drawn folded from the start just shows. The height is read
 * only of a card that `canFold`.
 */
function useFoldsFrom(
  card: RefObject<HTMLElement | null>,
  line: RefObject<HTMLElement | null>,
  { applies, canFold }: { applies: boolean; canFold: boolean },
) {
  const height = useRef<number>(undefined);
  useLayoutEffect(() => {
    const was = height.current;
    height.current = canFold ? card.current?.offsetHeight : undefined;
    const folded = line.current;
    if (
      !applies ||
      !folded ||
      was === undefined ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    folded.animate(
      {
        alignItems: ["flex-start", "flex-start"],
        height: [`${String(was)}px`, `${String(folded.offsetHeight)}px`],
      },
      { duration: CARRY_MS, easing: CARRY_EASING },
    );
  });
}

/** A card's buttons, along its foot or, for one of several, at the end of the bar that heads it. */
function CardButtons({
  children,
  isRow = false,
  start,
}: {
  children: ReactNode;
  isRow?: boolean;
  start?: ReactNode;
}) {
  return isRow ? (
    <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
      {start !== undefined && <div className="mr-1.5">{start}</div>}
      {children}
    </div>
  ) : (
    <ChatBoxActions className="mt-0 ml-0 px-4 pt-4 pb-3.5" start={start}>
      {children}
    </ChatBoxActions>
  );
}

/**
 * A card's words as a press on it takes them, with what came of an earlier
 * press, or nothing for one the agent can't act on.
 */
function pressedMessage(
  message: MessageDraft,
  card: SessionMessageDataPart.MessageSendDataPart["card"],
  done?: { as: string; link?: string },
): SessionMessageDataPart.MessageSendDataPart | undefined {
  if (!isAgentSendable(message)) {
    return undefined;
  }
  return {
    ...wordsOf(message),
    ...(message.called ? { called: message.called } : {}),
    card,
    ...(done && {
      done: {
        as: done.as,
        ...(done.link !== undefined && { link: done.link }),
      },
    }),
    kind: message.kind,
    ...(message.via ? { via: message.via } : {}),
  };
}

/**
 * The buttons the agent named, the first standing and the rest in its menu
 * above Share. While the agent does one, it spins in the first's place
 * and none can be pressed.
 */
function ActionButtons({
  actions,
  doing,
  isDisabled = false,
  onPress,
  stopsAtBlank,
  variant,
  shareRow,
}: {
  actions: readonly string[];
  doing: string | undefined;
  isDisabled?: boolean;
  onPress: (action: string) => void;
  /** Goes to a blank left in the words and says so, in place of the press. */
  stopsAtBlank?: () => boolean;
  variant: "brand" | "secondary";
  shareRow?: ReactNode;
}) {
  const [first, ...rest] = actions;
  const isOff = isDisabled || doing !== undefined;
  const isAtBlank = useRef(false);
  const press = (action: string) => {
    isAtBlank.current = stopsAtBlank?.() ?? false;
    if (!isAtBlank.current) {
      onPress(action);
    }
  };
  const main = (
    <Button
      data-message-press
      disabled={isOff}
      onClick={() => {
        if (first !== undefined) {
          press(first);
        }
      }}
      size="compact"
      variant={variant}
    >
      {doing !== undefined && <Spinner className="size-3" />}
      {doing ?? first}
    </Button>
  );
  if (rest.length === 0 && !shareRow) {
    return main;
  }
  return (
    <ButtonGroup aria-label="What to do with it">
      {main}
      {/* Not modal: a modal menu takes focus and the page from under it,
      and a card drawn inside the Markdown editor is redrawn when the editor
      loses them, taking the menu's trigger, and so the menu, with it. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="More actions"
            className="px-1.5"
            disabled={isOff}
            size="compact"
            variant={variant}
          >
            <CaretDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            // The keyboard is in the blank the press went to.
            if (isAtBlank.current) {
              event.preventDefault();
              isAtBlank.current = false;
            }
          }}
          side="bottom"
        >
          {rest.map((action) => (
            <DropdownMenuItem
              key={action}
              onSelect={() => {
                press(action);
              }}
            >
              {action}
            </DropdownMenuItem>
          ))}
          {rest.length > 0 && shareRow && <DropdownMenuSeparator />}
          {shareRow}
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}

/**
 * Where a sent message went, opened as any link in a reply opens: in the app's
 * browser on a plain click, with the default browser a right click away.
 */
function SentLinkButton({ kind, link }: { kind: MessageKind; link: string }) {
  const gestures = useOpenGestures(
    { kind: "page", url: link },
    { isLink: true },
  );
  return (
    <Button
      onAuxClick={gestures.onAuxClick}
      onClick={gestures.onClick}
      onContextMenu={gestures.onContextMenu}
      size="compact"
      variant="secondary"
    >
      <SiteIcon className="size-3.5" href={link} />
      {openSentLabel(kind, link)}
    </Button>
  );
}

/**
 * What the button opening a sent message says: the app its address is in,
 * for Gmail and Slack, and otherwise what was sent.
 */
function openSentLabel(kind: MessageKind, link: string): string {
  const host = URL.parse(link)?.hostname ?? "";
  if (host === "mail.google.com") {
    return "Open in Gmail";
  }
  if (host === "slack.com" || host.endsWith(".slack.com")) {
    return "Open in Slack";
  }
  return OPEN_SENT[kind];
}

const OPEN_SENT: Record<MessageKind, string> = {
  chat: "Open message",
  comment: "Open comment",
  email: "Open email",
  other: "Open",
  post: "Open post",
  prompt: "Open",
  text: "Open message",
};

/**
 * Words to send to someone, drawn as the thing they are rather than as prose: what it is and who it is for, the subject and body in the
 * reply's own type, and the ways out. The subject and body each copy from the
 * control that shows while they are hovered, an address copies when clicked,
 * and Copy takes the whole. The ways out show once the card's fence closes,
 * so nothing half-written is copied or sent, and stay put from then on.
 *
 * On macOS anything shares to Messages or wherever the user picks; in a
 * chat's own reply, the agent's buttons ask it to do what they say.
 *
 * In a chat's own reply, until it is sent, Edit turns the card into a form
 * (who it goes to, an email's copies and subject, the body), and Done keeps
 * what was typed while Cancel drops it. Every way out takes the card as
 * edited. An edit is kept with the chat's records, on every device; once Send
 * is pressed, the card shows what Send took, from the person's message that
 * carries it.
 *
 * A message that is a new version of an earlier one (`edit`) tints its new
 * words, each saying what it replaced while pointed at; its ⋯ hides the tint
 * and copies the original, and is gone while the card shows the person's edit,
 * whose own menu takes its place.
 * A card that a later card in the chat replaces (`RevisedMessagesContext`)
 * folds to one line, Earlier version, until it is opened, so only the newest
 * version offers Send; a card already sent, or being sent, stays whole. One of
 * several wordings in a reply (`alternativesOf`) folds the same way, with no
 * label, once the agent has done another of them, and its buttons are off
 * while the agent is on one.
 *
 * One of a set (`joined`) is drawn in the set's card with no box of its own: a
 * row with its own recipient and buttons, or a numbered message of a thread
 * whose Edit and Copy show while it is pointed at.
 */
export function MessageCard({
  copy = 0,
  edit,
  file,
  isStreaming = false,
  joined,
  message: revised,
}: {
  /** How many cards that read the same come before this one in its reply. */
  copy?: number;
  edit?: MessageEdit;
  /** The file the message lives in, when it has one, opened from the head. */
  file?: { name: string; open: () => void };
  isStreaming?: boolean;
  joined?: JoinedPlace;
  message: MessageDraft;
}) {
  const [showsChanges, setShowsChanges] = useState(true);
  const [showsOriginal, setShowsOriginal] = useState(false);
  const [isOpened, setIsOpened] = useState(false);
  const revisedMessages = useContext(RevisedMessagesContext);
  const part = useContext(ReplyPartContext);
  const sends = useContext(MessageCardSendsContext);
  const { chatId } = useContext(MarkdownChatContext);
  const edits = useMessageCardEdits(chatId);
  const isPrompt = isSendablePrompt(revised);
  // The card is named by the words the agent wrote, whatever it shows now.
  const fence = !part
    ? undefined
    : isPrompt
      ? promptFenceOf(part.text, revised.body)
      : sends && isAgentSendable(revised)
        ? (joined?.fence ?? messageFenceOf(part.text, revised, copy))
        : undefined;
  const card =
    part && fence !== undefined
      ? { fence, partId: part.metadata.id }
      : undefined;
  const key = card && messageCardKey(card);
  const [draft, setDraft] = useKeptById(cardDraftsAtom, key);
  // Once a button is pressed, the card shows what the press took, and once it
  // is done, what the agent was told to send.
  const state = card && !isPrompt ? sends?.stateOf(card) : undefined;
  const promptSent =
    card && isPrompt
      ? promptSentAt(part?.metadata ?? {}, card.fence)
      : undefined;
  const sentWords =
    state?.words ??
    (promptSent?.body === undefined ? undefined : { body: promptSent.body });
  // One of a set whose first message alone names the account goes from it too.
  const written =
    revised.from === undefined && joined?.from !== undefined
      ? { ...revised, from: joined.from }
      : revised;
  const base = sentWords ? withWords(written, sentWords) : written;
  const isDone =
    card !== undefined &&
    !isPrompt &&
    messageDoneAt(part?.metadata ?? {}, card.fence) !== undefined;
  const stored =
    key === undefined || isDone
      ? undefined
      : edits?.find((each) => messageCardKey(each.card) === key);
  // Shown at once, and only while the records still hold what it was set
  // over: an edit never flickers back while its write is on its way, and
  // another device's edit after it still shows.
  const [pending, setPending] = useState<{
    over: typeof stored;
    words: MessageWords | undefined;
  }>();
  const editCard = useEditMessageCard({
    onError: () => {
      setPending(undefined);
      toast.error("Couldn’t save your edit");
    },
  });
  const edited = pending && pending.over === stored ? pending.words : stored;
  const isEdited = edited !== undefined && !isSameMessage(edited, base);
  const message = isEdited ? withWords(base, edited) : base;
  // A blank is a field, which a mark across it would cut.
  const stretches =
    isSameButAccount(message, revised) && blanksIn(message.body) === 0
      ? edit?.stretches
      : undefined;
  // From the agent's words, so a body the person empties keeps its actions.
  const settled = !isStreaming && revised.body !== "";
  const isSending =
    card !== undefined && !isPrompt && sends?.doing(card) !== undefined;
  const editKind = editKindOf(revised);
  const editable =
    settled &&
    card !== undefined &&
    chatId !== undefined &&
    editKind !== undefined &&
    !isDone &&
    promptSent === undefined;
  const isEditing = editable && draft !== undefined;
  // A prompt's brackets are often its own to keep.
  const fills =
    editable && !isPrompt && !isEditing && !isSending && !showsOriginal;
  const cardRef = useRef<HTMLDivElement>(null);
  const isSent = isPrompt
    ? promptSent !== undefined
    : state !== undefined || isDone;
  const isRevised =
    !isSent &&
    part !== undefined &&
    revisedMessages.has(revisedMessageKey(part.metadata.id, revised));
  const alternatives =
    settled && part && card && !isPrompt && !joined
      ? alternativesOf(part.text, card.fence)
      : [];
  const isPassedOver =
    !isDone &&
    alternatives.some((each) => messageDoneAt(part?.metadata ?? {}, each));
  const isAlternativeSending = alternatives.some(
    (each) =>
      part &&
      sends?.doing({ fence: each, partId: part.metadata.id }) !== undefined,
  );
  const isFolded =
    settled &&
    (joined === undefined || joined.isOneEach) &&
    !isOpened &&
    !isEditing &&
    !isSending &&
    (isRevised || isPassedOver);
  const foldedRef = useRef<HTMLButtonElement>(null);
  useFoldsFrom(cardRef, foldedRef, {
    applies: isPassedOver && !isRevised,
    canFold: alternatives.length > 0,
  });
  const setEdited = (
    next: MessageWords,
  ): SessionMessageDataPart.EditedMessage | undefined => {
    if (key === undefined || !card || !chatId || !editKind) {
      return undefined;
    }
    const words = isSameMessage(next, base)
      ? undefined
      : { ...wordsOf(next), kind: editKind };
    if (words === undefined && edited === undefined) {
      return undefined;
    }
    setPending({ over: stored, words });
    editCard({ card, id: chatId, ...(words && { words }) });
    return { ...wordsOf(next), card, kind: editKind };
  };
  const pickAccount =
    editable && !isEditing && !isSending && !showsOriginal
      ? (from: string) => {
          setEdited({ ...wordsOf(message), from });
        }
      : undefined;
  const onWords = joined?.onWords;
  const place = joined?.fence;
  useEffect(() => {
    if (onWords && place !== undefined) {
      onWords(place, message, pickAccount);
    }
  });
  const fill = (field: "body" | "subject" | "to") =>
    fills
      ? (text: string) => {
          setEdited({ ...wordsOf(message), [field]: text });
        }
      : undefined;
  const editButton = editable && (
    <Button
      aria-label={joined ? "Edit" : undefined}
      className={cn(joined && "px-1.5")}
      disabled={isSending}
      onClick={() => {
        setDraft(wordsOf(message));
      }}
      size="compact"
      variant={joined ? "ghost-muted" : "secondary"}
    >
      <PencilSimpleIcon />
      {!joined && "Edit"}
    </Button>
  );
  const finishEditing = () => {
    // The agent is on the words the card has, so the form waits for it.
    if (isSending) {
      return undefined;
    }
    const words = draft && trimmedRecipients(draft);
    setDraft(undefined);
    return words && !isSameMessage(words, message)
      ? setEdited(words)
      : undefined;
  };
  const onFormOpen = sends?.onFormOpen;
  useEffect(() => (isEditing ? onFormOpen?.(finishEditing) : undefined));
  // The agent's words, while the Edited menu shows them in place of the edit.
  const shown = showsOriginal && isEdited ? base : message;
  const editsTo =
    draft !== undefined &&
    (draft.to !== undefined ||
      message.kind === "email" ||
      message.kind === "text" ||
      message.kind === "chat");
  const ccRef = useRef<HTMLTextAreaElement>(null);
  const bccRef = useRef<HTMLTextAreaElement>(null);
  const setField = (field: keyof MessageWords) => (value: string) => {
    if (draft) {
      setDraft({ ...draft, [field]: value });
    }
  };
  const formKeys = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      setDraft(undefined);
    } else if (
      event.key === "Enter" &&
      (isMacOS() ? event.metaKey : event.ctrlKey)
    ) {
      event.preventDefault();
      finishEditing();
    }
  };
  const addField = (field: "bcc" | "cc") => {
    if (!draft) {
      return;
    }
    flushSync(() => {
      setDraft({ ...draft, [field]: "" });
    });
    (field === "cc" ? ccRef : bccRef).current?.focus();
  };
  const addsCopies =
    isEditing &&
    message.kind === "email" &&
    (draft.cc === undefined || draft.bcc === undefined);
  // The account's own menu shows which was picked, so that alone is no edit to look back from.
  const showsEdited =
    editable && isEdited && !isEditing && !isSameButAccount(message, base);
  // One menu at a time: the person's edit has its own, with its own original.
  const showsRevision =
    edit !== undefined && settled && !isEditing && !showsEdited;
  if (isFolded) {
    return (
      <button
        className={cn(
          "not-prose flex w-full min-w-0 items-center gap-2.5 py-2 text-left text-[13px] leading-5 text-muted-foreground hover:text-foreground",
          joined
            ? "border-b border-border/60 px-4"
            : "my-2 chat-box px-4 first:mt-0 last:mb-0",
        )}
        data-message-card={key}
        onClick={() => {
          setIsOpened(true);
        }}
        ref={foldedRef}
        type="button"
      >
        <ChatBoxIcon>
          {!joined && <MessageMark message={message} />}
        </ChatBoxIcon>
        {isRevised && <span className="shrink-0">Earlier version</span>}
        <span className="min-w-0 flex-1 truncate">
          {withAddressesWrittenOut(message.body)}
        </span>
        <span className="shrink-0 text-xs">Show</span>
      </button>
    );
  }

  // One each often share the subject the set's own head has.
  const subject =
    joined && shown.subject === joined.subject ? "" : (shown.subject ?? "");
  const bodyWords = (
    <p className="text-[15px]/6 whitespace-pre-wrap" dir="auto">
      {stretches ? (
        <EditedBody stretches={stretches} />
      ) : shown.body && isStreaming ? (
        <ArrivingWords stretches={arrivingStretches} text={shown.body} />
      ) : shown.body ? (
        <BodyWords onFill={fill("body")} text={shown.body} />
      ) : (
        " "
      )}
    </p>
  );

  const editingButtons = (
    <CardButtons isRow={joined !== undefined}>
      <CancelButton
        onClick={() => {
          setDraft(undefined);
        }}
        size="compact"
        variant="ghost-muted"
      >
        Cancel
      </CancelButton>
      <Button
        disabled={isSending}
        onClick={finishEditing}
        size="compact"
        variant="brand"
      >
        Done
        <ShortcutKeys accelerator="CmdOrCtrl+Enter" aria-hidden />
      </Button>
    </CardButtons>
  );
  const editedMenu = showsEdited && (
    <EditedMenu
      getOriginal={() => base}
      isRevertDisabled={isSending}
      onRevert={() => {
        setShowsOriginal(false);
        setEdited(base);
      }}
      onShowOriginal={setShowsOriginal}
      showsOriginal={showsOriginal}
    />
  );
  const bodyField = isEditing && (
    <InlineField
      block
      className="text-[15px]/6"
      focusAtEnd
      label="Body"
      multiline
      onChange={setField("body")}
      value={draft.body}
    />
  );
  const boxClassName = cn(
    stretches && "message-edits",
    joined &&
      (isEditing
        ? "bg-brand-500/5"
        : !joined.isLast && joined.isOneEach && "border-b border-border/60"),
  );
  const changes = stretches && !showsChanges ? "hidden" : undefined;

  if (joined && !joined.isOneEach) {
    return (
      <div
        className={cn(
          "group/message relative flex gap-3 px-4 focus-within:bg-foreground/3 hover:bg-foreground/3",
          boxClassName,
        )}
        data-changes={changes}
        data-message-card={key}
        onKeyDown={isEditing ? formKeys : undefined}
        ref={cardRef}
        data-message-blanks
      >
        <div
          aria-hidden
          className="flex w-5 shrink-0 flex-col items-center text-[13px] font-medium text-muted-foreground tabular-nums"
        >
          <span
            className={cn(
              "h-2.5 w-0.5 shrink-0",
              joined.place > 1 && "bg-foreground/12",
            )}
          />
          <span className="grid h-6 shrink-0 place-items-center">
            {joined.place}
          </span>
          {!joined.isLast && <span className="w-0.5 flex-1 bg-foreground/12" />}
        </div>
        <div className="min-w-0 flex-1 py-2.5">
          {bodyField || bodyWords}
          {(isEditing || (settled && (message.actions?.length ?? 0) > 0)) && (
            <div className="mt-2 flex">
              {isEditing ? (
                editingButtons
              ) : (
                <MessageActions
                  cardRef={cardRef}
                  fence={fence}
                  getMessage={() => message}
                  isRow
                  kind={message.kind}
                />
              )}
            </div>
          )}
        </div>
        {editedMenu && (
          <div className="shrink-0 py-2 text-xs text-muted-foreground">
            {editedMenu}
          </div>
        )}
        {settled && !isEditing && (
          <div className="absolute -top-5 right-3.5 z-10 flex items-center rounded-lg bg-popover p-0.5 opacity-0 shadow-float-sm group-focus-within/message:opacity-100 group-hover/message:opacity-100">
            {editButton}
            <CopyWholeButton getMessage={() => shown} isIcon />
          </div>
        )}
      </div>
    );
  }

  const headEnd =
    file || addsCopies || showsRevision || showsEdited ? (
      <span className="-my-0.5 flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
        {addsCopies && (
          <>
            {draft.cc === undefined && (
              <Button
                onClick={() => {
                  addField("cc");
                }}
                size="xs"
                variant="ghost-muted"
              >
                Cc
              </Button>
            )}
            {draft.bcc === undefined && (
              <Button
                onClick={() => {
                  addField("bcc");
                }}
                size="xs"
                variant="ghost-muted"
              >
                Bcc
              </Button>
            )}
          </>
        )}
        {file && (
          <button
            className="flex min-w-0 items-center gap-1 rounded-sm px-1 py-1 hover:text-foreground"
            onClick={file.open}
            type="button"
          >
            <span className="truncate">{file.name}</span>
            <ArrowUpRightIcon className="size-3.5 shrink-0" />
          </button>
        )}
        {showsRevision && (
          <RevisionMenu
            canShowChanges={stretches !== undefined}
            getOriginal={() => ({
              ...revised,
              body: edit.original.body,
              subject: edit.original.subject,
            })}
            onShowChanges={setShowsChanges}
            showsChanges={showsChanges}
          />
        )}
        {editedMenu}
      </span>
    ) : undefined;
  // One the agent calls something else ("support reply") says so in a line.
  const isMail =
    message.kind === "email" && /^$|email$/i.test(message.called ?? "");
  // An email's fields each have a row. Anything else is headed by who it is
  // for and where it goes from, and one of a set by who it is for.
  const heads: readonly CardField[] =
    joined || !isMail ? (joined ? ["to"] : ["from", "to"]) : [];
  const words: MessageWords = isEditing ? draft : { ...shown, subject };
  const showsField = (field: CardField) =>
    isEditing
      ? draft[field] !== undefined ||
        (isMail && field === "subject") ||
        (field === "to" && editsTo)
      : Boolean(words[field]) ||
        // The two every email has keep their rows while they are written.
        (isMail &&
          isStreaming &&
          !joined &&
          (field === "to" || field === "subject"));
  const rows = CARD_FIELDS.filter(
    (field) =>
      !heads.includes(field) &&
      !(field === "from" && joined?.from !== undefined) &&
      showsField(field),
  );
  const isLine = !joined && !(isMail && rows.length > 0);
  const endsRow = isLine || joined ? undefined : isEditing ? "to" : rows[0];
  const valueOf = (field: CardField, className?: string): ReactNode => {
    const value = words[field] ?? "";
    if (field === "from" && value !== "" && (!isEditing || shown.accounts)) {
      return (
        <AccountName
          account={value}
          accounts={shown.accounts}
          isPlain={isLine}
          onPick={isEditing ? setField("from") : pickAccount}
        />
      );
    }
    if (isEditing) {
      return (
        <InlineField
          className={className}
          label={FIELD_LABEL[field]}
          onChange={setField(field)}
          placeholder={heads.includes(field) ? FIELD_LABEL[field] : undefined}
          ref={field === "cc" ? ccRef : field === "bcc" ? bccRef : undefined}
          value={value}
        />
      );
    }
    if (field !== "subject") {
      return (
        <NamesAndAddresses
          copies={field !== "from"}
          isPlain={isLine && heads.includes(field)}
          onFill={field === "to" ? fill("to") : undefined}
          text={value}
        />
      );
    }
    return (
      <span className={cn("min-w-0 flex-1", className)} dir="auto">
        {isStreaming ? (
          <ArrivingWords stretches={arrivingStretches} text={value} />
        ) : (
          <WithBlanks onFill={fill("subject")} text={value} />
        )}
      </span>
    );
  };
  const fieldRows = rows.map((field) => (
    <MailRow
      copy={
        field === "subject" && !isEditing && subject !== ""
          ? {
              label: "Copy subject",
              onCopy: () => navigator.clipboard.writeText(subject),
            }
          : undefined
      }
      end={field === endsRow ? headEnd : undefined}
      key={field}
      label={FIELD_LABEL[field]}
    >
      {valueOf(field, field === "subject" ? "font-semibold" : undefined)}
    </MailRow>
  ));
  // As wide as their words, since they stand beside others on their line.
  const inLine = "max-w-full min-w-24 flex-none";
  const where = placeOf(message);
  const lineTitle =
    message.kind === "prompt" ? (
      <span className="flex min-w-0 items-baseline gap-1 font-normal text-muted-foreground">
        {isEditing && editsTo ? (
          <>
            <span className="shrink-0">Message for</span>
            {valueOf("to", cn(inLine, "font-medium text-foreground"))}
          </>
        ) : (
          <span className="min-w-0">
            <PromptFor to={shown.to} />
          </span>
        )}
      </span>
    ) : showsField("to") ? (
      valueOf("to", inLine)
    ) : (
      messageHead(message)
    );
  const buttons = !settled ? undefined : isEditing ? (
    editingButtons
  ) : shown !== message ? (
    <CardButtons isRow={joined !== undefined}>
      <CopyWholeButton getMessage={() => shown} label="Copy original" />
      <Button
        onClick={() => {
          setShowsOriginal(false);
        }}
        size="compact"
        variant="secondary"
      >
        <EyeIcon />
        Show edited
      </Button>
    </CardButtons>
  ) : message.kind === "prompt" ? (
    <PromptActions
      editButton={editButton}
      fence={fence}
      message={message}
      onSent={() => {
        // The sent mark keeps the words from here on.
        setEdited(base);
      }}
    />
  ) : (
    <MessageActions
      cardRef={cardRef}
      editButton={editButton}
      fence={fence}
      getMessage={() => message}
      isDisabled={isAlternativeSending}
      isRow={joined !== undefined}
      kind={message.kind}
    />
  );

  const Frame = joined ? "div" : ChatBox;
  return (
    <Frame
      className={cn(
        boxClassName,
        !joined &&
          "not-prose my-2 px-0 py-0 text-card-foreground first:mt-0 last:mb-0",
        isEditing &&
          !joined &&
          "border-brand-500/50 outline-3 outline-brand-500/15 [outline-style:solid]",
      )}
      data-changes={changes}
      data-message-card={key}
      onKeyDown={isEditing ? formKeys : undefined}
      ref={cardRef}
      data-message-blanks
      {...(joined ? {} : { isWide: true })}
    >
      {joined ? (
        <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 bg-foreground/5 px-4 py-1.5">
          <div className="flex min-w-0 flex-[1_1_12rem] text-[15px]/5">
            {showsField("to") ? valueOf("to") : messageHead(message)}
          </div>
          {headEnd}
          {buttons}
        </div>
      ) : isLine ? (
        <LineHead
          details={
            message.kind === "prompt"
              ? []
              : [
                  showsField("to") && where,
                  showsField("from") && valueOf("from", cn(inLine, "min-w-40")),
                ]
          }
          end={headEnd}
          icon={<MessageMark message={message} />}
          title={lineTitle}
        />
      ) : undefined}
      {rows.length > 0 && <div className="px-4 pt-1">{fieldRows}</div>}
      <div
        className={cn(
          "group/part relative mx-4 pt-3",
          (joined || !buttons) && "pb-4",
        )}
      >
        {bodyField || bodyWords}
        {
          // With no subject, Copy already takes just the body.
          !isEditing && subject !== "" && (
            <PartCopyButton
              className="top-2.5"
              label="Copy body"
              onCopy={() => copyWords(shown.body, shown.kind)}
            />
          )
        }
      </div>
      {!joined && buttons}
    </Frame>
  );
}

/** The fields over a card's body, in the order they stand. */
const CARD_FIELDS = ["from", "to", "cc", "bcc", "subject"] as const;
type CardField = (typeof CARD_FIELDS)[number];

const FIELD_LABEL: Record<CardField, string> = {
  bcc: "Bcc",
  cc: "Cc",
  from: "From",
  subject: "Subject",
  to: "To",
};

/** Where a message is in the set whose card it is drawn in. */
interface JoinedPlace {
  fence: number;
  isLast: boolean;
  /** The account the set's head says they all go from. */
  from: string | undefined;
  isOneEach: boolean;
  /** Told the message as its card shows it, and how to change its account while it can, whenever it is drawn. */
  onWords: (
    fence: number,
    message: MessageDraft,
    pickAccount: ((account: string) => void) | undefined,
  ) => void;
  /** Its number in the set, from 1. */
  place: number;
  /** The subject the set's head says they share. */
  subject: string | undefined;
}

/**
 * Several messages the agent wrote to be handled together, in one card: a
 * thread's in order down a numbered line, or one each to several people as
 * rows with their own buttons. The buttons at its foot are for every message
 * the agent has not already done, and stop being offered once it has done
 * them all. A set a later reply rewrote folds to one line.
 */
function MessageSetCard({ set }: { set: MessageSet }) {
  const { isOneEach, messages, title, together } = set;
  const part = useContext(ReplyPartContext);
  const sends = useContext(MessageCardSendsContext);
  const sources = useContext(MessageEditSourcesContext);
  const revisedMessages = useContext(RevisedMessagesContext);
  const drafts = useAtomValue(cardDraftsAtom);
  const [isOpened, setIsOpened] = useState(false);
  const words = useRef(new Map<number, MessageDraft>());
  const accountPicks = useRef(new Map<number, (account: string) => void>());
  const [pickedAccount, setPickedAccount] = useState<string>();
  const cardRef = useRef<HTMLDivElement>(null);
  const blanks = useBlankStop(cardRef);
  const [first] = messages;
  if (!part || !first) {
    return null;
  }
  const { id: partId, messageId } = part.metadata;
  const states = messages.map(({ fence, isArriving, message }) => ({
    card: { fence, messageId, partId },
    doing: sends?.doing({ fence, partId }),
    done: messageDoneAt(part.metadata, fence),
    fence,
    isArriving,
    isRevised: revisedMessages.has(revisedMessageKey(partId, message)),
    message,
    wasPressed: sends?.stateOf({ fence, partId }) !== undefined,
  }));
  const isArriving = states.some((state) => state.isArriving);
  const isRewritten = isOneEach
    ? states.every((state) => state.isRevised)
    : states.some((state) => state.isRevised);
  const kind = messageKindOf(first.message.kind);
  const name = `${String(messages.length)} ${pluralOf(first.message.called ?? kind.label.toLowerCase())}`;
  const { subject } = first.message;
  const shared =
    isOneEach && messages.every(({ message }) => message.subject === subject)
      ? subject
      : undefined;
  const heading = shared ?? title;
  const { from } = first.message;
  // The first's stands for one that names none.
  const sharedFrom = messages.every(
    ({ message }) => (message.from ?? from) === from,
  )
    ? from
    : undefined;
  const mark = <MessageMark message={first.message} />;
  if (
    isRewritten &&
    !isOpened &&
    !isArriving &&
    !states.some(({ done, wasPressed }) => done || wasPressed)
  ) {
    return (
      <button
        className="not-prose my-2 flex w-full min-w-0 items-center gap-2.5 chat-box px-4 py-2 text-left text-[13px] leading-5 text-muted-foreground first:mt-0 last:mb-0 hover:text-foreground"
        onClick={() => {
          setIsOpened(true);
        }}
        type="button"
      >
        <ChatBoxIcon>{mark}</ChatBoxIcon>
        <span className="shrink-0">Earlier version</span>
        <span className="min-w-0 flex-1 truncate">{heading ?? name}</span>
        <span className="shrink-0 text-xs">Show</span>
      </button>
    );
  }
  const left = states.filter(
    ({ done, isRevised }) => !done && !(isOneEach && isRevised),
  );
  const wordsNow = () =>
    states.map(({ fence, message }) => words.current.get(fence) ?? message);
  const press = (action: string) => {
    const pressed = (left.length > 0 ? left : states).flatMap(
      ({ card, done, fence, message }) => {
        const each = pressedMessage(
          words.current.get(fence) ?? message,
          card,
          done,
        );
        return each ? [each] : [];
      },
    );
    if (pressed.length > 0) {
      sends?.press({ action, messages: pressed });
    }
  };
  // A row's own button spins in its row; this one, when it was pressed.
  const doing = left.find(
    (state) => state.doing !== undefined && together.includes(state.doing),
  )?.doing;
  const isBusy = left.some(
    ({ doing: each, fence }) =>
      each !== undefined || drafts[messageCardKey({ fence, partId })],
  );
  const outcome = isOneEach ? undefined : states[0]?.done;
  const offers = sends && left.length > 0 && together.length > 0;
  const next = left.length === 0 ? outcome?.next : undefined;
  const isMail = first.message.kind === "email";
  const account = sharedFrom !== undefined && (
    <AccountName
      account={pickedAccount ?? sharedFrom}
      key="account"
      accounts={first.message.accounts}
      isPlain={!isMail}
      onPick={
        // One already done went from the account it says.
        sends && !isArriving && !isBusy && !states.some(({ done }) => done)
          ? (picked) => {
              for (const pick of accountPicks.current.values()) {
                pick(picked);
              }
            }
          : undefined
      }
    />
  );
  return (
    <ChatBox
      className="not-prose my-2 px-0 py-0 text-card-foreground first:mt-0 last:mb-0"
      data-message-set=""
      isWide
      ref={cardRef}
    >
      {isMail && (account || shared !== undefined) ? (
        <div className="px-4 pt-1">
          {account && <MailRow label="From">{account}</MailRow>}
          {shared !== undefined && (
            <MailRow label="Subject">
              <span className="font-semibold" dir="auto">
                {shared}
              </span>
            </MailRow>
          )}
        </div>
      ) : (
        <LineHead
          details={[
            !isOneEach && first.message.to && (
              <NamesAndAddresses copies key="to" text={first.message.to} />
            ),
            account,
          ]}
          icon={mark}
          title={heading ?? name}
        />
      )}
      {states.map(({ fence, isArriving: isStreaming, message }, index) => (
        <MessageCard
          edit={
            sources && !isStreaming
              ? findMessageEdit(message, sources)
              : undefined
          }
          isStreaming={isStreaming}
          joined={{
            fence,
            from: sharedFrom,
            isLast: index === states.length - 1,
            isOneEach,
            onWords: (at, now, pickAccount) => {
              words.current.set(at, now);
              if (pickAccount) {
                accountPicks.current.set(at, pickAccount);
              } else {
                accountPicks.current.delete(at);
              }
              if (at === first.fence) {
                setPickedAccount(now.from);
              }
            },
            place: index + 1,
            subject: shared,
          }}
          key={fence}
          message={message}
        />
      ))}
      {!isArriving && (
        <ChatBoxActions
          className={cn(
            "mt-0 ml-0 px-4 pb-3.5",
            isOneEach ? "border-t border-border/60 pt-3" : "pt-1",
          )}
          start={
            left.length === 0 && outcome ? (
              <DoneAs as={outcome.as} at={new Date(outcome.at)} />
            ) : undefined
          }
        >
          <CopyAllButton
            getText={() =>
              wordsNow()
                .map((message) =>
                  isOneEach && message.to
                    ? `To: ${message.to}\n${wholeOf(message)}`
                    : message.body,
                )
                .join("\n\n")
            }
            kind={first.message.kind}
            variant={together.length === 0 ? "brand" : "secondary"}
          />
          {left.length === 0 && outcome?.link && (
            <SentLinkButton kind={first.message.kind} link={outcome.link} />
          )}
          {offers && (
            <ActionButtons
              actions={together}
              doing={doing}
              isDisabled={isBusy}
              onPress={press}
              stopsAtBlank={blanks.stop}
              variant="brand"
            />
          )}
          {sends && next && (
            <ActionButtons
              actions={[next]}
              doing={states.find((state) => state.doing === next)?.doing}
              onPress={press}
              variant="brand"
            />
          )}
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}

/** Copy All, taking every message of a set, and saying so for a moment. */
function CopyAllButton({
  getText,
  kind,
  variant,
}: {
  getText: () => string;
  kind: MessageKind;
  variant: "brand" | "secondary";
}) {
  const { active: copied, trigger: showCopied } = useTimedFlag();
  const copyAll = async () => {
    await copyWords(getText(), kind);
    showCopied();
  };
  return (
    <Button onClick={() => void copyAll()} size="compact" variant={variant}>
      <CopyCheckIcon isCopied={copied} />
      {copied ? "Copied" : "Copy all"}
    </Button>
  );
}

/** What kind of card an edit is kept as, or nothing for one that can't be edited. */
function editKindOf(message: MessageDraft) {
  if (isSendablePrompt(message)) {
    return "prompt" as const;
  }
  return isAgentSendable(message) ? message.kind : undefined;
}

/** A message's words and who it goes to, leaving out what it does not have. */
function wordsOf(message: MessageWords): MessageWords {
  return {
    body: message.body,
    ...(message.subject !== undefined && { subject: message.subject }),
    ...(message.from !== undefined && { from: message.from }),
    ...(message.to !== undefined && { to: message.to }),
    ...(message.cc !== undefined && { cc: message.cc }),
    ...(message.bcc !== undefined && { bcc: message.bcc }),
  };
}

/** Whether two versions of a card say the same to the same people, whichever account they go from. */
function isSameButAccount(a: MessageWords, b: MessageWords): boolean {
  return isSameMessage({ ...a, from: b.from }, b);
}

/**
 * A message with other words and recipients, keeping what it is and where it
 * goes. Its account is only ever changed for another, so words that name none,
 * as from a build that did not read it, leave the one the message has.
 */
function withWords(message: MessageDraft, words: MessageWords): MessageDraft {
  const {
    bcc: _bcc,
    body: _body,
    cc: _cc,
    subject: _subject,
    to: _to,
    ...rest
  } = message;
  return { ...rest, ...wordsOf(words) };
}

/** Recipients and the account as typed, trimmed, and gone where the field was left empty. */
function trimmedRecipients(words: MessageWords): MessageWords {
  const { bcc, cc, from, to, ...rest } = words;
  const trimmed = (value: string | undefined) => value?.trim() || undefined;
  return wordsOf({
    ...rest,
    bcc: trimmed(bcc),
    cc: trimmed(cc),
    from: trimmed(from),
    to: trimmed(to),
  });
}

/**
 * A rewritten message's ⋯: Hide Changes takes the tint off its new words and
 * Show Changes puts it back, where the agent's own version has any marked, and
 * Copy Original takes the earlier text.
 */
function RevisionMenu({
  canShowChanges,
  getOriginal,
  onShowChanges,
  showsChanges,
}: {
  canShowChanges: boolean;
  getOriginal: () => MessageDraft;
  onShowChanges: (shows: boolean) => void;
  showsChanges: boolean;
}) {
  return (
    // Not modal, for the same reason as the Send menu.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label="More"
          className="grid size-6 place-items-center rounded-md hover:bg-foreground/6 hover:text-foreground [&_svg]:size-4"
          type="button"
        >
          <DotsThreeIcon />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom">
        {canShowChanges && (
          <DropdownMenuItem
            onSelect={() => {
              onShowChanges(!showsChanges);
            }}
          >
            {showsChanges ? (
              <EyeSlashIcon className="size-4" />
            ) : (
              <EyeIcon className="size-4" />
            )}
            {showsChanges ? "Hide Changes" : "Show Changes"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => {
            const original = getOriginal();
            void copyWords(wholeOf(original), original.kind);
          }}
        >
          <CopyIcon className="size-4" />
          Copy Original
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The person's edit's menu, under the word Edited in the card's head: Show
 * Original puts the agent's words in its place, and the head then says
 * Original, until Show Edited is picked here or pressed under the body; Copy
 * Original takes them, and Revert to Original drops the edit.
 */
function EditedMenu({
  getOriginal,
  isRevertDisabled,
  onRevert,
  onShowOriginal,
  showsOriginal,
}: {
  getOriginal: () => MessageDraft;
  isRevertDisabled: boolean;
  onRevert: () => void;
  onShowOriginal: (shows: boolean) => void;
  showsOriginal: boolean;
}) {
  return (
    // Not modal, for the same reason as the Send menu.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          className={cn(
            "flex items-center gap-0.5 rounded-md px-1.5 py-1 hover:bg-foreground/6 hover:text-foreground data-[state=open]:bg-foreground/6 data-[state=open]:text-foreground [&_svg]:size-3",
            showsOriginal && "bg-foreground/6 text-foreground",
          )}
          type="button"
        >
          {showsOriginal ? "Original" : "Edited"}
          <CaretDownIcon />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom">
        <DropdownMenuItem
          onSelect={() => {
            onShowOriginal(!showsOriginal);
          }}
        >
          <EyeIcon className="size-4" />
          {showsOriginal ? "Show Edited" : "Show Original"}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            const original = getOriginal();
            void copyWords(wholeOf(original), original.kind);
          }}
        >
          <CopyIcon className="size-4" />
          Copy Original
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={isRevertDisabled} onSelect={onRevert}>
          <ArrowCounterClockwiseIcon className="size-4" />
          Revert to Original
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One of the card's words made editable where it stands: the same type and
 * wrap as when read, on a faint ground that the padding extends past the
 * text, so pressing Edit moves no word. A line wraps rather than scrolls.
 */
function InlineField({
  block = false,
  className,
  focusAtEnd = false,
  label,
  multiline = false,
  onChange,
  placeholder,
  ref,
  value,
}: {
  /** Takes the row's whole width, for the body. */
  block?: boolean;
  className?: string;
  /** Takes the caret at its end once shown. */
  focusAtEnd?: boolean;
  label: string;
  multiline?: boolean;
  onChange: (value: string) => void;
  /** What it is for, where nothing beside it says. */
  placeholder?: string | undefined;
  ref?: Ref<HTMLTextAreaElement>;
  value: string;
}) {
  const ownRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = ownRef.current;
    if (focusAtEnd && field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }, [focusAtEnd]);
  return (
    <textarea
      aria-label={label}
      className={cn(
        "-mx-1 -my-0.5 field-sizing-content min-w-0 resize-none rounded bg-foreground/[0.04] px-1 py-0.5 outline-none focus:bg-brand-500/8 focus:ring-1 focus:ring-brand-500/30",
        block ? "block w-[calc(100%+0.5rem)]" : "flex-1",
        className,
      )}
      dir="auto"
      placeholder={placeholder}
      onChange={(event) => {
        onChange(
          multiline
            ? event.currentTarget.value
            : event.currentTarget.value.replaceAll("\n", " "),
        );
      }}
      onKeyDown={(event) => {
        // A line has no line breaks; Return there does nothing.
        if (
          !multiline &&
          event.key === "Enter" &&
          !event.metaKey &&
          !event.ctrlKey
        ) {
          event.preventDefault();
        }
      }}
      ref={(node) => {
        ownRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      }}
      rows={1}
      value={value}
    />
  );
}

/**
 * The words in each card's open edit form, by card key. Kept outside the card
 * because a reply that finishes arriving is drawn again as one document, which
 * mounts its cards afresh, and an edit begun once a card's fence closed would
 * otherwise close with the rest of the reply still streaming in. Kept with
 * the window's layout, so words typed into an open form are still there after
 * the window reloads, a renderer crash included, though only Done, or the
 * next message the person sends, saves them to the chat.
 */
const cardDraftsAtom = keptAtom<Readonly<Record<string, MessageWords>>>(
  "layout",
  "message-card-edit-forms.v1",
  {},
  (value, initial) =>
    z
      .record(
        z.string(),
        z.object({
          bcc: z.string().optional(),
          body: z.string(),
          cc: z.string().optional(),
          from: z.string().optional(),
          subject: z.string().optional(),
          to: z.string().optional(),
        }),
      )
      .safeParse(value).data ?? initial,
);

/**
 * A ```message fence in a reply, drawn as the card while it streams in. Once
 * the fence is closed, a message that is a new version of one earlier in the
 * chat shows what changed (`findMessageEdit`). The first message of a set
 * draws the whole set, from its reply's text, and the others draw nothing.
 */
export function MessageFence({
  code,
  isArriving,
  textBefore,
}: {
  code: string;
  isArriving: boolean;
  /** The reply's rendered text in front of the fence. */
  textBefore: () => string;
}) {
  const sources = useContext(MessageEditSourcesContext);
  const part = useContext(ReplyPartContext);
  const { isStreaming } = useContext(MarkdownChatContext);
  const message = parseMessage(code);
  const sets = part ? messageSetsIn(part.text) : [];
  const place =
    sets.length > 0 ? [...textBefore().matchAll(MESSAGE_FENCE)].length : 0;
  const set = sets.find(({ messages }) =>
    messages.some(({ fence }) => fence === place),
  );
  // One on its own is a card like any other, once no more can join it.
  if (set && (set.messages.length > 1 || isStreaming)) {
    return set.messages[0]?.fence === place ? (
      <MessageSetCard set={set} />
    ) : null;
  }
  const edit =
    sources && !isArriving ? findMessageEdit(message, sources) : undefined;
  const copy = isArriving ? 0 : messageCopiesIn(textBefore(), message);
  return (
    <MessageCard
      copy={copy}
      edit={edit}
      isStreaming={isArriving}
      message={
        set && !message.actions
          ? { ...message, actions: set.together }
          : message
      }
    />
  );
}

/**
 * A revised body with its new words tinted (`.message-edit`), each pointed at
 * saying what it replaced, when anything was there.
 */
function EditedBody({ stretches }: { stretches: readonly EditStretch[] }) {
  return stretches.map((stretch, index) =>
    stretch.kind === "kept" ? (
      <BodyWords key={index} text={stretch.text} />
    ) : stretch.was ? (
      <Tooltip key={index}>
        <TooltipTrigger asChild>
          <span className="message-edit">
            <BodyWords text={stretch.text} />
          </span>
        </TooltipTrigger>
        <TooltipContent>
          <span className="block font-medium text-muted-foreground">
            {/* copy: neil */}
            Previously
          </span>
          <span className="line-clamp-6 whitespace-pre-wrap">
            {withAddressesWrittenOut(stretch.was)}
          </span>
        </TooltipContent>
      </Tooltip>
    ) : (
      <span className="message-edit" key={index}>
        <BodyWords text={stretch.text} />
      </span>
    ),
  );
}

/** Copy, taking the whole message as it pastes, and saying so for a moment. */
function CopyWholeButton({
  getMessage,
  isIcon = false,
  label = "Copy",
  variant = "secondary",
}: {
  getMessage: () => MessageDraft;
  isIcon?: boolean;
  label?: string;
  variant?: "brand" | "secondary";
}) {
  const { active: copied, trigger: showCopied } = useTimedFlag();
  const copyWhole = async () => {
    const message = getMessage();
    await copyWords(wholeOf(message), message.kind);
    showCopied();
  };
  return (
    <Button
      aria-label={isIcon ? label : undefined}
      className={cn(isIcon && "px-1.5")}
      onClick={() => void copyWhole()}
      size="compact"
      variant={isIcon ? "ghost-muted" : variant}
    >
      <CopyCheckIcon isCopied={copied} />
      {!isIcon && (copied ? "Copied" : label)}
    </Button>
  );
}

/**
 * Where a prompt goes, as the head of its card says it: another app's agent
 * by name, or a new chat, in the project of the chat it is in when that chat
 * has one.
 */
function PromptFor({ to }: { to?: string }) {
  const { chatId } = useContext(MarkdownChatContext);
  const projectId = useListedChat(chatId ?? NO_CHAT)?.project;
  const project = useProjectsById().get(projectId ?? "");
  return (
    <>
      {"Message for "}
      <span className="font-medium text-foreground">{to ?? "a new chat"}</span>
      {to === undefined && project && (
        <>
          {" in "}
          <span
            className="font-medium text-(--project-tint-ink) project-tint"
            style={projectTint(projectColor(project))}
          >
            {project.emoji ? `${project.emoji} ` : ""}
            {project.name}
          </span>
        </>
      )}
    </>
  );
}

/** No chat, for a card outside one, which no listed chat matches. */
const NO_CHAT = ChatIdSchema.parse("no-chat");

/**
 * A prompt's ways out. One for a new chat, in a reply, has Send, which starts
 * that chat on these words in this chat's project and model and opens it the
 * way a link to a chat opens; once sent, the card says when and has Open chat
 * in its place, on every device, so it is never sent twice by accident. A
 * prompt for another app's agent, or one outside a reply, only copies, and
 * Copy is then the filled button.
 */
function PromptActions({
  editButton,
  fence,
  message,
  onSent,
}: {
  /** Edit, where the card can be edited. */
  editButton?: ReactNode;
  /** The card's place among its reply's message fences, which Send names. */
  fence: number | undefined;
  message: MessageDraft;
  /** Called once Send has started the chat. */
  onSent: () => void;
}) {
  const part = useContext(ReplyPartContext);
  const { chatId } = useContext(MarkdownChatContext);
  const gesturesFor = useGesturesFor();
  const queryClient = useQueryClient();
  const send = useMutation(
    rpcClient.workspace.chats.sendPrompt.mutationOptions(),
  );
  const getMessage = () => message;
  if (!part || !chatId || fence === undefined) {
    return (
      <CardButtons>
        <CopyWholeButton getMessage={getMessage} variant="brand" />
      </CardButtons>
    );
  }
  const sent = promptSentAt(part.metadata, fence);

  // Opened as a link to the chat in a reply opens: beside on a plain click,
  // in a tab of its own on a modified one.
  const openChat = (chat: ChatId, event: ClickModifiers) => {
    const gestures = gesturesFor(
      { href: chatHref(chat), kind: "screen" },
      { isLink: true },
    );
    const open = gestures.destinations.find((entry) => entry.id === "open");
    gestures
      .opening(() => {
        open?.run();
      })
      .onClick(event);
  };

  const sendIt = async (event: ClickModifiers) => {
    let started;
    try {
      started = await send.mutateAsync({
        body: message.body,
        fence,
        id: chatId,
        messageId: part.metadata.messageId,
        partId: part.metadata.id,
        sessionId: part.metadata.sessionId,
      });
    } catch (error) {
      toast.error("Couldn’t start the chat", { cause: error });
      return;
    }
    if (started.sessionId) {
      // Known at once to the chat's screen, which asks for its session.
      queryClient.setQueryData(
        rpcClient.workspace.chats.session.queryKey({
          input: { id: started.chat },
        }),
        { sessionId: started.sessionId },
      );
    }
    onSent();
    // The window opens only a chat its list has.
    await chatListed(queryClient, started.listed);
    openChat(started.chat, event);
  };

  if (sent) {
    const at = new Date(sent.at);
    return (
      <CardButtons start={<SentAt at={at} />}>
        <CopyWholeButton getMessage={getMessage} />
        <Button
          onClick={(event) => {
            openChat(sent.chat, modifiersOf(event));
          }}
          size="compact"
          variant="secondary"
        >
          <ChatCircleIcon />
          Open chat
        </Button>
      </CardButtons>
    );
  }
  return (
    <CardButtons>
      {editButton}
      <CopyWholeButton getMessage={getMessage} />
      <Button
        disabled={send.isPending}
        onClick={(event) => void sendIt(modifiersOf(event))}
        size="compact"
        variant="brand"
      >
        Send
      </Button>
    </CardButtons>
  );
}

/** What came of a card's button, at the start of its foot, with when the agent did it. */
function DoneAs({ as, at }: { as: string; at: Date }) {
  return (
    <span
      className="text-[13px] text-muted-foreground tabular-nums"
      title={formatAbsoluteTime(at)}
    >
      {doneWords(as, at)}
    </span>
  );
}

/** When a prompt was sent, at the start of its card's foot. */
function SentAt({ at }: { at: Date }) {
  return (
    <span
      className="text-[13px] text-muted-foreground tabular-nums"
      title={formatAbsoluteTime(at)}
    >
      Sent {sentTime(at)}
    </span>
  );
}

/**
 * What leads a card's head: the logo of the app the message goes to, where
 * the workspace or the directory has the one the agent named (`appNamed`), or
 * the glyph of its kind.
 */
function MessageMark({
  message: { called, kind, via },
}: {
  message: MessageDraft;
}) {
  const app = appNamed(via ?? called, useAppsBySlug());
  const glyph = messageKindOf(kind).icon;
  return app ? (
    // The words beside it say the app's name.
    <span aria-hidden className="contents">
      <AppIcon
        className="size-5"
        fallback={glyph}
        icon={app.icon}
        name={app.name}
        site={app.site}
        size="sm"
      />
    </span>
  ) : (
    glyph
  );
}

type ClickModifiers = {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

/** The keys held at a click, kept past the click for an open that comes later. */
function modifiersOf(event: ClickModifiers): ClickModifiers {
  const { altKey, ctrlKey, metaKey, shiftKey } = event;
  return { altKey, ctrlKey, metaKey, shiftKey };
}

/** What a card is, as its head says it: "Email", "X post", "WhatsApp message". */
function messageHead({ called, kind, via }: MessageDraft): string {
  const name = called ?? messageKindOf(kind).label.toLowerCase();
  const head =
    via && !name.toLowerCase().includes(via.toLowerCase())
      ? `${via} ${name}`
      : name;
  return `${head.charAt(0).toUpperCase()}${head.slice(1)}`;
}

/** Where a message goes, beside the name of who it is for: "Slack", or what it is where that says more. */
function placeOf(message: MessageDraft): string {
  const { called, kind, via } = message;
  const head = messageHead(message);
  return via &&
    ((kind === "chat" && !called) ||
      head.toLowerCase() === `${via} message`.toLowerCase())
    ? via
    : head;
}

/**
 * Text cut at its links and blanks for `ArrivingWords`: a link as its
 * underlined label and a blank muted. A link still being written never
 * gets here, since the reply leaves it out until it is whole.
 */
function arrivingStretches(text: string) {
  return messageStretches(text).flatMap((stretch) =>
    stretch.href === undefined
      ? blankStretches(stretch.text)
      : [
          {
            className:
              "underline decoration-muted-foreground/50 underline-offset-2",
            text: stretch.text,
          },
        ],
  );
}

/**
 * A message's body, each link in it one to open and each blank a field to
 * fill, `onFill` getting the whole body back. Without it a blank is only muted.
 */
function BodyWords({
  onFill,
  text,
}: {
  onFill?: (text: string) => void;
  text: string;
}) {
  const stretches = messageStretches(text);
  return stretches.map(({ href, text: words }, index) =>
    href === undefined ? (
      <WithBlanks
        key={index}
        onFill={
          onFill &&
          ((filled) => {
            onFill(
              stretches
                .map((each, at) =>
                  at === index
                    ? filled
                    : each.href === undefined
                      ? each.text
                      : `[${each.text}](${each.href})`,
                )
                .join(""),
            );
          })
        }
        text={words}
      />
    ) : (
      <InlineLink href={href} key={index}>
        {words}
      </InlineLink>
    ),
  );
}

/**
 * Puts a message's words on the clipboard: as formatted text whose links stay
 * links, beside plain text with each address written out. Words with no link
 * go as they are, and so does a prompt, which another agent reads as Markdown.
 */
async function copyWords(text: string, kind: MessageKind): Promise<void> {
  const stretches = messageStretches(text);
  if (kind === "prompt" || stretches.every(({ href }) => href === undefined)) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const page = document.implementation.createHTMLDocument("");
  for (const { href, text: words } of stretches) {
    if (href === undefined) {
      words.split("\n").forEach((line, index) => {
        page.body.append(
          ...(index > 0 ? [page.createElement("br")] : []),
          line,
        );
      });
    } else {
      const link = page.createElement("a");
      link.href = href;
      link.textContent = words;
      page.body.append(link);
    }
  }
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/html": new Blob([page.body.innerHTML], { type: "text/html" }),
      "text/plain": new Blob([withAddressesWrittenOut(text)], {
        type: "text/plain",
      }),
    }),
  ]);
}

/** Everything, the way it pastes: an email's subject over its body. */
function wholeOf(message: MessageDraft): string {
  return message.subject
    ? `Subject: ${message.subject}\n\n${message.body}`
    : message.body;
}
