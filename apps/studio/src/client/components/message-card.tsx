import { CancelButton } from "@/client/components/ui/answer-buttons";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { CopyButton } from "@/client/components/copy-button";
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
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { useOpenInApp } from "@/client/hooks/use-open-in-app";
import {
  useGesturesFor,
  useOpenGestures,
} from "@/client/hooks/use-open-target";
import { SiteIcon } from "@/client/components/inline-link";
import { formatAbsoluteTime } from "@/client/lib/relative-time";
import { toast } from "@/client/lib/toast";
import { useTimedFlag } from "@/client/hooks/use-timed-flag";
import { ArrivingWords } from "@/client/components/arriving-words";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  ChatIdSchema,
  isAgentSendable,
  isSendablePrompt,
  type MessageDraft,
  type MessageKind,
  messageActionsOf,
  messageCopiesIn,
  messageDoneAt,
  messageFenceOf,
  parseMessage,
  promptFenceOf,
  promptSentAt,
} from "@instrument-org/workspace/client";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { EnvelopeSimpleIcon } from "@phosphor-icons/react/EnvelopeSimple";
import { EyeIcon } from "@phosphor-icons/react/Eye";
import { EyeSlashIcon } from "@phosphor-icons/react/EyeSlash";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { ExportIcon } from "@phosphor-icons/react/Export";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dayOfYear, timeOfDay } from "@/client/lib/date-words";
import { isSameDay } from "date-fns/isSameDay";
import {
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { z } from "zod";

import {
  useEditMessageCard,
  useMessageCardEdits,
} from "@/client/hooks/use-message-card-edits";
import { useKeptById } from "@/client/lib/kept-by-id";
import { keptAtom } from "@/client/lib/kept-state";

import {
  ChatBox,
  ChatBoxActions,
  ChatBoxBody,
  ChatBoxHead,
  ChatBoxIcon,
} from "./chat-box";
import { MarkdownChatContext } from "./markdown-chat-context";
import {
  isSameMessage,
  messageCardKey,
  MessageCardSendsContext,
  type MessageWords,
} from "./message-card-sends";
import { messageKindOf } from "./message-kind";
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
import { useAppsBySlug } from "./window/apps-by-slug";
import { chatListed } from "./window/chat-list-query";
import { useListedChat } from "./window/chat-tab-menu";
import { projectColor } from "./window/project-colors";
import { projectTint } from "./window/project-tint";
import { useProjectsById } from "./window/projects-by-id";
import { chatHref } from "@/shared/window/window-href";

const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Gmail's own address, which is all the browser row needs to name the browser. */
const GMAIL_HOME = "https://mail.google.com/";

/**
 * The ways out of a message: Copy takes the whole, and Send opens an email
 * filled in, in the mail app or in Gmail, or shares anything else.
 *
 * Any card but a prompt in a chat's own reply has the buttons the agent named
 * (`messageActionsOf`): the first filled, the rest in its menu above the ways
 * out, each asking the chat's agent to do what it says; with none, Copy is the
 * filled one. The pressed one spins while that turn runs, and once the agent
 * marks the card done it says what came of it, with what was made a click away
 * where it has an address; a turn that ends without the mark leaves the
 * buttons to press again.
 */
function MessageActions({
  editButton,
  fence,
  getMessage,
  kind,
}: {
  /** Edit, where the card can be edited, set after any status line. */
  editButton?: ReactNode;
  /** The card's place among its reply's message fences, where Send asks the agent. */
  fence: number | undefined;
  getMessage: () => MessageDraft;
  kind: MessageKind;
}) {
  const openExternal = useOpenExternalLink();
  const share = useMutation(rpcClient.utils.shareText.mutationOptions());
  const { data: targets } = useQuery(
    rpcClient.utils.sendTargets.queryOptions({
      enabled: kind === "email",
      staleTime: Infinity,
    }),
  );
  // Named and marked the way every Open With names the browser.
  const browser = useOpenInApp(
    kind === "email" ? { url: GMAIL_HOME } : undefined,
  );
  const part = useContext(ReplyPartContext);
  const sends = useContext(MessageCardSendsContext);
  const canShare = isMacOS();

  const shareIt = () => {
    share.mutate({ text: getMessage().body });
  };

  const message = getMessage();
  if (kind !== "email" && fence === undefined) {
    return (
      <ChatBoxActions>
        <CopyWholeButton getMessage={getMessage} />
        {canShare && (
          <Button onClick={shareIt} size="compact" variant="brand">
            <ExportIcon />
            Share
          </Button>
        )}
      </ChatBoxActions>
    );
  }

  const shareRow = canShare && (
    <DropdownMenuItem onSelect={shareIt}>
      <ExportIcon className="size-4" />
      Share…
    </DropdownMenuItem>
  );
  // An email's ways out are a mail app, Gmail and Share; anything else has
  // only Share, and off macOS none, when Send stands alone.
  const waysOut =
    kind === "email" ? (
      <>
        <DropdownMenuItem
          onSelect={() => {
            openExternal(mailtoOf(getMessage()), { addReferral: false });
          }}
        >
          <SendTargetIcon
            fallback={<EnvelopeSimpleIcon />}
            target={targets?.mail}
          />
          Open in {targets?.mail?.name ?? "Mail"}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            openExternal(gmailOf(getMessage()), { addReferral: false });
          }}
        >
          <SendTargetIcon fallback={<ArrowSquareOutIcon />} target={browser} />
          {browser.appName
            ? `Open Gmail in ${browser.appName}`
            : "Open in Gmail"}
        </DropdownMenuItem>
        {shareRow}
      </>
    ) : (
      shareRow || undefined
    );

  if (!part || !sends || fence === undefined) {
    return (
      <ChatBoxActions>
        <CopyWholeButton getMessage={getMessage} />
        {/* Not modal: a modal menu takes focus and the page from under it,
        and a card drawn inside the Markdown editor is redrawn when the editor
        loses them, taking the menu's trigger, and so the menu, with it. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button size="compact" variant="brand">
              Send
              <CaretDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="bottom">
            {waysOut}
          </DropdownMenuContent>
        </DropdownMenu>
      </ChatBoxActions>
    );
  }

  const done = messageDoneAt(part.metadata, fence);
  if (done) {
    const { link } = done;
    return (
      <ChatBoxActions start={<DoneAs as={done.as} at={new Date(done.at)} />}>
        <CopyWholeButton getMessage={getMessage} />
        {link && <SentLinkButton kind={kind} link={link} />}
      </ChatBoxActions>
    );
  }

  const card = {
    fence,
    messageId: part.metadata.messageId,
    partId: part.metadata.id,
  };
  const doing = sends.doing(card);
  const press = (action: string) => {
    if (!isAgentSendable(message)) {
      return;
    }
    sends.press({
      action,
      body: message.body,
      card,
      kind: message.kind,
      ...(message.subject ? { subject: message.subject } : {}),
      ...(message.to ? { to: message.to } : {}),
      ...(message.cc ? { cc: message.cc } : {}),
      ...(message.bcc ? { bcc: message.bcc } : {}),
      ...(message.via ? { via: message.via } : {}),
    });
  };
  const [first, ...rest] = messageActionsOf(message);
  if (first === undefined && doing === undefined) {
    return (
      <ChatBoxActions>
        {editButton}
        <CopyWholeButton getMessage={getMessage} variant="brand" />
      </ChatBoxActions>
    );
  }
  const main = (
    <Button
      disabled={doing !== undefined}
      onClick={() => {
        if (first !== undefined) {
          press(first);
        }
      }}
      size="compact"
      variant="brand"
    >
      {doing !== undefined && <Spinner className="size-3" />}
      {doing ?? first}
    </Button>
  );
  return (
    <ChatBoxActions>
      {editButton}
      <CopyWholeButton getMessage={getMessage} />
      {rest.length > 0 || waysOut ? (
        <ButtonGroup aria-label="What to do with it">
          {main}
          {/* Not modal, for the same reason as the menu above. */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label="More actions"
                className="px-1.5"
                disabled={doing !== undefined}
                size="compact"
                variant="brand"
              >
                <CaretDownIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="bottom">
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
              {rest.length > 0 && waysOut && <DropdownMenuSeparator />}
              {waysOut}
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      ) : (
        main
      )}
    </ChatBoxActions>
  );
}

/**
 * Where a sent message went, opened as any link in a reply opens: in the app's
 * browser on a plain click, with the default browser a right click away.
 */
function SentLinkButton({ kind, link }: { kind: MessageKind; link: string }) {
  const gestures = useOpenGestures(
    { kind: "page", url: link },
    { addReferral: false, isLink: true },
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
 * An email opens filled in, in the mail app or in Gmail in the browser, each
 * named with its icon, and on macOS anything shares to Messages or wherever
 * the user picks; in a chat's own reply, Send asks the chat's agent to send
 * it.
 *
 * In a chat's own reply, until it is sent, Edit turns the card into a form
 * (who it goes to, an email's copies and subject, the body), and Done keeps
 * what was typed while Cancel drops it. Every way out takes the card as
 * edited. An edit is kept with the chat's records, on every device; once Send
 * is pressed, the card shows what Send took, from the person's message that
 * carries it.
 *
 * A message that is a new version of earlier text (`edit`) tints its new
 * words, each saying what it replaced while pointed at; its ⋯ hides the tint
 * and copies the original, and is gone while the card shows the person's edit,
 * whose own menu takes its place.
 * A card that a later card in the chat replaces (`RevisedMessagesContext`)
 * folds to one line, Earlier version, until it is opened, so only the newest
 * version offers Send; a card already sent, or being sent, stays whole.
 */
export function MessageCard({
  copy = 0,
  edit,
  file,
  isStreaming = false,
  message: revised,
}: {
  /** How many cards that read the same come before this one in its reply. */
  copy?: number;
  edit?: MessageEdit;
  /** The file the message lives in, when it has one, opened from the head. */
  file?: { name: string; open: () => void };
  isStreaming?: boolean;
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
        ? messageFenceOf(part.text, revised, copy)
        : undefined;
  const card =
    part && fence !== undefined
      ? { fence, partId: part.metadata.id }
      : undefined;
  const key = card && messageCardKey(card);
  const [draft, setDraft] = useKeptById(cardDraftsAtom, key);
  // Once a button is pressed, the card shows what the press took.
  const lastPress = card && !isPrompt ? sends?.lastPress(card) : undefined;
  const promptSent =
    card && isPrompt
      ? promptSentAt(part?.metadata ?? {}, card.fence)
      : undefined;
  const sentWords =
    lastPress ??
    (promptSent?.body === undefined ? undefined : { body: promptSent.body });
  const base = sentWords ? withWords(revised, sentWords) : revised;
  const stored =
    key === undefined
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
  const stretches = isSameMessage(message, revised)
    ? edit?.stretches
    : undefined;
  const kind = messageKindOf(message.kind);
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
    !(isPrompt ? promptSent : messageDoneAt(part?.metadata ?? {}, card.fence));
  const isEditing = editable && draft !== undefined;
  const isSent = isPrompt
    ? promptSent !== undefined
    : lastPress !== undefined ||
      (card !== undefined &&
        messageDoneAt(part?.metadata ?? {}, card.fence) !== undefined);
  const isFolded =
    settled &&
    !isOpened &&
    !isEditing &&
    !isSending &&
    !isSent &&
    part !== undefined &&
    revisedMessages.has(revisedMessageKey(part.metadata.id, revised));
  const setEdited = (next: MessageWords) => {
    if (key === undefined || !card || !chatId || !editKind) {
      return;
    }
    const words = isSameMessage(next, base)
      ? undefined
      : { ...wordsOf(next), kind: editKind };
    if (words === undefined && edited === undefined) {
      return;
    }
    setPending({ over: stored, words });
    editCard({ card, id: chatId, ...(words && { words }) });
  };
  const editButton = editable && (
    <Button
      disabled={isSending}
      onClick={() => {
        setDraft(wordsOf(message));
      }}
      size="compact"
      variant="secondary"
    >
      <PencilSimpleIcon />
      Edit
    </Button>
  );
  const finishEditing = () => {
    if (draft) {
      setEdited(trimmedRecipients(draft));
    }
    setDraft(undefined);
  };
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
  const fieldKeys = (event: React.KeyboardEvent) => {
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
  const showsEdited = editable && isEdited && !isEditing;
  // One menu at a time: the person's edit has its own, with its own original.
  const showsRevision =
    edit !== undefined && settled && !isEditing && !showsEdited;
  const headLabel =
    message.kind === "prompt"
      ? undefined
      : message.via
        ? `${message.via} ${kind.label.toLowerCase()}`
        : kind.label;

  if (isFolded) {
    return (
      <button
        className="not-prose my-2 flex w-full min-w-0 items-center gap-2.5 chat-box px-3.5 py-2 text-left text-[13px] leading-5 text-muted-foreground first:mt-0 last:mb-0 hover:text-foreground"
        onClick={() => {
          setIsOpened(true);
        }}
        type="button"
      >
        <ChatBoxIcon>
          <MessageMark glyph={kind.icon} via={message.via} />
        </ChatBoxIcon>
        <span className="shrink-0">Earlier version</span>
        <span className="min-w-0 flex-1 truncate">{message.body}</span>
        <span className="shrink-0 text-xs">Show</span>
      </button>
    );
  }

  const subject = shown.subject ?? "";
  const bodyWords = (
    <p className="text-sm/5.5 whitespace-pre-wrap">
      {stretches ? (
        <EditedBody stretches={stretches} />
      ) : shown.body && isStreaming ? (
        <ArrivingWords stretches={placeholderStretches} text={shown.body} />
      ) : shown.body ? (
        <WithPlaceholders text={shown.body} />
      ) : (
        " "
      )}
    </p>
  );

  return (
    <ChatBox
      className={cn(
        "not-prose my-2 text-card-foreground first:mt-0 last:mb-0",
        stretches && "message-edits",
        isEditing &&
          "border-brand-500/50 outline-3 outline-brand-500/15 [outline-style:solid]",
      )}
      data-changes={stretches && !showsChanges ? "hidden" : undefined}
      isWide
    >
      <ChatBoxHead
        end={
          file || addsCopies || showsRevision || showsEdited ? (
            <span className="-my-1 flex items-center gap-0.5 text-muted-foreground">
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
              {showsEdited && (
                <EditedMenu
                  getOriginal={() => base}
                  onRevert={() => {
                    setShowsOriginal(false);
                    setEdited(base);
                  }}
                  onShowOriginal={setShowsOriginal}
                  showsOriginal={showsOriginal}
                />
              )}
            </span>
          ) : undefined
        }
        icon={<MessageMark glyph={kind.icon} via={message.via} />}
        title={
          // Wraps, so every recipient of a long list stays in view.
          <span className="block text-[13px] font-normal wrap-break-word text-muted-foreground">
            {isEditing && editsTo ? (
              // The recipients become a field where they stand.
              <span className="flex min-w-0 items-baseline gap-1">
                <span className="shrink-0">
                  {headLabel === undefined ? "Message for" : `${headLabel} to`}
                </span>
                <InlineField
                  className="font-medium text-foreground"
                  label="To"
                  onChange={setField("to")}
                  onKeyDown={fieldKeys}
                  value={draft.to ?? ""}
                />
              </span>
            ) : (
              <>
                {headLabel === undefined ? (
                  <PromptFor to={shown.to} />
                ) : (
                  <>
                    {headLabel}
                    {shown.to && (
                      <>
                        {" to "}
                        <Recipient to={shown.to} />
                      </>
                    )}
                    {shown.cc && (
                      <>
                        {", cc "}
                        <Recipient to={shown.cc} />
                      </>
                    )}
                    {shown.bcc && (
                      <>
                        {", bcc "}
                        <Recipient to={shown.bcc} />
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </span>
        }
      />
      {isEditing ? (
        <>
          {(["cc", "bcc"] as const).map(
            (field) =>
              draft[field] !== undefined && (
                <EditRow key={field} label={field === "cc" ? "Cc" : "Bcc"}>
                  <InlineField
                    label={field === "cc" ? "Cc" : "Bcc"}
                    onChange={setField(field)}
                    onKeyDown={fieldKeys}
                    ref={field === "cc" ? ccRef : bccRef}
                    value={draft[field]}
                  />
                </EditRow>
              ),
          )}
          {(message.kind === "email" || draft.subject !== undefined) && (
            <EditRow label="Subject">
              <InlineField
                className="font-medium"
                label="Subject"
                onChange={setField("subject")}
                onKeyDown={fieldKeys}
                value={draft.subject ?? ""}
              />
            </EditRow>
          )}
          <ChatBoxBody className="mt-2">
            <InlineField
              block
              className="text-sm/5.5"
              focusAtEnd
              label="Body"
              multiline
              onChange={setField("body")}
              onKeyDown={fieldKeys}
              value={draft.body}
            />
          </ChatBoxBody>
        </>
      ) : (
        <>
          {subject !== "" && (
            <CopyablePart label="Copy subject" value={subject}>
              <p className="flex items-baseline text-sm/5.5">
                <span className="mr-1 shrink-0 text-muted-foreground">
                  Subject
                </span>{" "}
                <span className="min-w-0 flex-1 font-medium">
                  {isStreaming ? (
                    <ArrivingWords
                      stretches={placeholderStretches}
                      text={subject}
                    />
                  ) : (
                    <WithPlaceholders text={subject} />
                  )}
                </span>
              </p>
            </CopyablePart>
          )}
          {subject !== "" ? (
            <CopyablePart label="Copy body" value={shown.body}>
              {bodyWords}
            </CopyablePart>
          ) : (
            // With no subject, Copy already takes just the body.
            <ChatBoxBody className="mt-2">{bodyWords}</ChatBoxBody>
          )}
        </>
      )}
      {settled &&
        (isEditing ? (
          <ChatBoxActions>
            <CancelButton
              onClick={() => {
                setDraft(undefined);
              }}
              size="compact"
              variant="ghost-muted"
            >
              Cancel
            </CancelButton>
            <Button onClick={finishEditing} size="compact" variant="brand">
              Done
              <ShortcutKeys accelerator="CmdOrCtrl+Enter" aria-hidden />
            </Button>
          </ChatBoxActions>
        ) : shown !== message ? (
          <ChatBoxActions>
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
          </ChatBoxActions>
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
            editButton={editButton}
            fence={fence}
            getMessage={() => message}
            kind={message.kind}
          />
        ))}
    </ChatBox>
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
    ...(message.to !== undefined && { to: message.to }),
    ...(message.cc !== undefined && { cc: message.cc }),
    ...(message.bcc !== undefined && { bcc: message.bcc }),
  };
}

/** A message with other words and recipients, keeping what it is and where it goes. */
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

/** Recipients as typed, trimmed, and gone where the field was left empty. */
function trimmedRecipients(words: MessageWords): MessageWords {
  const { bcc, cc, to, ...rest } = words;
  const trimmed = (value: string | undefined) => value?.trim() || undefined;
  return wordsOf({
    ...rest,
    bcc: trimmed(bcc),
    cc: trimmed(cc),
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
            void navigator.clipboard.writeText(wholeOf(getOriginal()));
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
  onRevert,
  onShowOriginal,
  showsOriginal,
}: {
  getOriginal: () => MessageDraft;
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
            void navigator.clipboard.writeText(wholeOf(getOriginal()));
          }}
        >
          <CopyIcon className="size-4" />
          Copy Original
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onRevert}>
          <ArrowCounterClockwiseIcon className="size-4" />
          Revert to Original
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A row of the card being edited, laid out as the subject's row is when read. */
function EditRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ChatBoxBody className="mt-2 flex items-baseline text-sm/5.5">
      <span className="mr-1 shrink-0 text-muted-foreground">{label}</span>
      {children}
    </ChatBoxBody>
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
  onKeyDown,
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
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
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
        onKeyDown(event);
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
 * the window reloads, a renderer crash included, though only Done saves them
 * to the chat.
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
          subject: z.string().optional(),
          to: z.string().optional(),
        }),
      )
      .safeParse(value).data ?? initial,
);

/**
 * A ```message fence in a reply, drawn as the card while it streams in. Once
 * the fence is closed, a message that is a new version of text earlier in the
 * chat shows what changed (`findMessageEdit`).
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
  const message = parseMessage(code);
  const edit =
    sources && !isArriving ? findMessageEdit(message.body, sources) : undefined;
  const copy = isArriving ? 0 : messageCopiesIn(textBefore(), message);
  return (
    <MessageCard
      copy={copy}
      edit={edit}
      isStreaming={isArriving}
      message={message}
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
      <WithPlaceholders key={index} text={stretch.text} />
    ) : stretch.was ? (
      <Tooltip key={index}>
        <TooltipTrigger asChild>
          <span className="message-edit">
            <WithPlaceholders text={stretch.text} />
          </span>
        </TooltipTrigger>
        <TooltipContent>
          <span className="block font-medium text-muted-foreground">
            {/* copy: neil */}
            Previously
          </span>
          <span className="line-clamp-6 whitespace-pre-wrap">
            {stretch.was}
          </span>
        </TooltipContent>
      </Tooltip>
    ) : (
      <span className="message-edit" key={index}>
        <WithPlaceholders text={stretch.text} />
      </span>
    ),
  );
}

/** Copy, taking the whole message as it pastes, and saying so for a moment. */
function CopyWholeButton({
  getMessage,
  label = "Copy",
  variant = "secondary",
}: {
  getMessage: () => MessageDraft;
  label?: string;
  variant?: "brand" | "secondary";
}) {
  const { active: copied, trigger: showCopied } = useTimedFlag();
  const copyWhole = async () => {
    await navigator.clipboard.writeText(wholeOf(getMessage()));
    showCopied();
  };
  return (
    <Button onClick={() => void copyWhole()} size="compact" variant={variant}>
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? "Copied" : label}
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
      <ChatBoxActions>
        <CopyWholeButton getMessage={getMessage} variant="brand" />
      </ChatBoxActions>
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
      <ChatBoxActions start={<SentAt at={at} />}>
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
      </ChatBoxActions>
    );
  }
  return (
    <ChatBoxActions>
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
    </ChatBoxActions>
  );
}

/**
 * What came of a card's button, at the start of its foot, with when the agent
 * did it. Words with a time of their own ("Scheduled for Monday, 9 AM") stand
 * alone, since a second time after them would read as part of them.
 */
function DoneAs({ as, at }: { as: string; at: Date }) {
  return (
    <span
      className="text-xs text-faint-foreground tabular-nums"
      title={formatAbsoluteTime(at)}
    >
      {/\d/.test(as) ? as : `${as} ${sentTime(at)}`}
    </span>
  );
}

/** When a prompt was sent, at the start of its card's foot. */
function SentAt({ at }: { at: Date }) {
  return (
    <span
      className="text-xs text-faint-foreground tabular-nums"
      title={formatAbsoluteTime(at)}
    >
      Sent {sentTime(at)}
    </span>
  );
}

/**
 * What leads a card's head: the logo of the app the message goes to, where
 * the workspace or the directory has one by the name the agent wrote, or the
 * glyph of its kind.
 */
function MessageMark({ glyph, via }: { glyph: ReactNode; via?: string }) {
  const apps = useAppsBySlug();
  const name = via?.trim().toLowerCase();
  const app = name
    ? [...apps.values()].find((each) => each.name.toLowerCase() === name)
    : undefined;
  return app ? (
    // The words beside it say the app's name.
    <span aria-hidden className="contents">
      <AppIcon
        className="size-4.5"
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

/** When a prompt was sent: its time today, its date before that. */
function sentTime(at: Date): string {
  const now = new Date();
  if (isSameDay(at, now)) {
    return timeOfDay(at);
  }
  return dayOfYear(at, now);
}

/** The icon of the app a Send row opens, or a glyph where there is none. */
function SendTargetIcon({
  fallback,
  target,
}: {
  fallback: ReactNode;
  target?: null | { iconUrl: null | string };
}) {
  return target?.iconUrl ? (
    <img alt="" className="size-4" src={target.iconUrl} />
  ) : (
    <span className="flex size-4 items-center justify-center [&_svg]:size-4">
      {fallback}
    </span>
  );
}

/** An address that copies when clicked, saying so in its tooltip. */
function CopyableAddress({ address }: { address: string }) {
  const [open, setOpen] = useState(false);
  const { active: copied, trigger } = useTimedFlag();
  return (
    // A press closes a tooltip, so it is held open while it says the copy
    // happened.
    <Tooltip onOpenChange={setOpen} open={open || copied}>
      <TooltipTrigger asChild>
        <button
          className="font-medium text-foreground underline decoration-muted-foreground decoration-dotted underline-offset-2"
          data-slot="message-address"
          onClick={() => {
            void navigator.clipboard.writeText(address).then(trigger);
          }}
          type="button"
        >
          {address}
        </button>
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : "Copy address"}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A part of the message with its own copy control, floated in the part's top
 * corner while hovered so the text keeps the card's full width.
 */
function CopyablePart({
  children,
  label,
  value,
}: {
  children: ReactNode;
  /** What the control copies, as its name: "Copy subject". */
  label: string;
  value: string;
}) {
  return (
    <ChatBoxBody className="group/part relative mt-2">
      {children}
      <CopyButton
        className="absolute top-0 right-0 rounded-sm bg-card p-1 text-muted-foreground opacity-0 shadow-xs ring-1 ring-border group-hover/part:opacity-100 hover:text-foreground focus-visible:opacity-100"
        iconSize={13}
        label={label}
        onCopy={() => navigator.clipboard.writeText(value)}
      />
    </ChatBoxBody>
  );
}

function gmailOf(message: MessageDraft): string {
  return `https://mail.google.com/mail/?${query({ bcc: addressesIn(message.bcc), body: message.body, cc: addressesIn(message.cc), fs: "1", su: message.subject, to: addressesIn(message.to), view: "cm" })}`;
}

function mailtoOf(message: MessageDraft): string {
  return `mailto:${addressesIn(message.to)}?${query({ bcc: addressesIn(message.bcc), body: message.body, cc: addressesIn(message.cc), subject: message.subject })}`;
}

/** The addresses in a list of recipients as written, as a mail link joins them. */
function addressesIn(recipients: string | undefined): string {
  return (recipients?.match(ADDRESS) ?? []).join(",");
}

/** The query a mail link carries, encoded the way mail apps read it. */
function query(params: Record<string, string | undefined>): string {
  return Object.entries(params)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? "")}`)
    .join("&");
}

/**
 * Who the message is for, as written. A name or a team is only read, so only
 * an email address copies: it is the one part the user would paste somewhere.
 */
function Recipient({ to }: { to: string }) {
  // A capturing split leaves every address at an odd index.
  const parts = to.split(new RegExp(`(${ADDRESS.source})`));
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <CopyableAddress address={part} key={index} />
    ) : (
      <span className="font-medium text-foreground" key={index}>
        <WithPlaceholders text={part} />
      </span>
    ),
  );
}

// A bracketed fill-in the agent left for the person, `[Landlord's name]`;
// not a link's label, which a `(` follows.
const PLACEHOLDER = /(\[[^[\]\n]+\](?!\())/;

/** Text cut at its placeholders, each muted, for `ArrivingWords`. */
function placeholderStretches(text: string) {
  // A capturing split leaves every placeholder at an odd index.
  return text
    .split(PLACEHOLDER)
    .map((part, index) =>
      index % 2 === 1
        ? { className: "text-muted-foreground", text: part }
        : { text: part },
    );
}

/** Text with each placeholder in it muted, so it reads as a blank to fill. */
function WithPlaceholders({ text }: { text: string }) {
  // A capturing split leaves every placeholder at an odd index.
  return text.split(PLACEHOLDER).map((part, index) =>
    index % 2 === 1 ? (
      <span className="text-muted-foreground" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** Everything, the way it pastes: an email's subject over its body. */
function wholeOf(message: MessageDraft): string {
  return message.subject
    ? `Subject: ${message.subject}\n\n${message.body}`
    : message.body;
}
