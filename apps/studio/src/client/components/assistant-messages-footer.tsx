import {
  type ChatId,
  type ReplyError,
  type SessionMessage,
  type SessionMessagePart,
  type TranscriptPart,
} from "@instrument-org/workspace/client";
import { FileTextIcon } from "@phosphor-icons/react/FileText";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";

import { useTabDeveloperMode } from "../hooks/use-developer-mode";
import { useDropToFit } from "../hooks/use-drop-to-fit";

import { formatDuration } from "../lib/format-time";
import { formatAbsoluteTime } from "../lib/relative-time";
import { logger } from "../lib/logger";
import { groupBySite } from "../lib/group-by-site";
import { modelsAnswering } from "../lib/models-answered";
import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "../lib/styles";
import { cn } from "../lib/utils";
import { rpcClient } from "../rpc/client";
import { BranchFromReply } from "./branch-from-reply";
import { ListenButton, useReadingOf } from "./listen/listen-button";
import { RateReply } from "./rate-reply";
import { ReplyErrors } from "./reply-errors";
import { UndoReplyFiles } from "./undo-reply-files";
import { CopyButton } from "./copy-button";
import { SiteMark } from "./site-mark";
import { modelInfoRows, TooltipRow } from "./model-usage-chip";
import { RelativeTime } from "./relative-time";
import { replyHtml } from "./reply-html";
import { SourceLink } from "./source-link";
import { useReleaseAutoScroll } from "./transcript-scroll-context";
import { Button } from "./ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface AssistantMessagesFooterProps {
  /**
   * Draw the row rather than waiting for the pointer. For a surface with no
   * reader to hover it: the row takes its space either way, so left to hover it
   * is a band of blank whose height is real and whose contents are not.
   */
  alwaysVisible?: boolean;
  /** The chat the reply is in, for undoing the files it changed; absent where it can't be undone. */
  chatId?: ChatId;
  /**
   * The turn this footer belongs to is still being produced, so the row holds
   * its space and shows nothing.
   *
   * The space is reserved from the moment the turn has anything in it, rather
   * than the row being mounted once the turn ends. Mounting it late puts a row's
   * worth of growth into the frame where the session has just stopped and
   * nothing is following the transcript, and unmounting it when the next turn
   * starts takes that height back out from under whatever the reader is on.
   */
  isTurnLive?: boolean;
  messages: readonly (SessionMessage.Assistant & {
    parts: readonly (SessionMessagePart.Type | TranscriptPart)[];
  })[];
  /** What went wrong behind the reply that no card says, which developer mode counts. */
  errors?: readonly ReplyError[] | undefined;
  /** Starts a new chat from this reply; absent where the transcript can't branch, such as a task's. */
  onBranch?: () => Promise<void>;
}

export function AssistantMessagesFooter({
  alwaysVisible = false,
  chatId,
  errors = [],
  isTurnLive = false,
  messages,
  onBranch,
}: AssistantMessagesFooterProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  useDropToFit({
    content: detailsRef,
    dropOrder: DROP_ORDER,
    row: rowRef,
    slot: slotRef,
  });
  const releaseAutoScroll = useReleaseAutoScroll();
  const countsErrors = useTabDeveloperMode() && errors.length > 0;
  const { data: ratedReplies } = useQuery(
    rpcClient.workspace.chats.live.ratedReplies.experimental_liveOptions({
      input: chatId === undefined ? skipToken : { id: chatId },
    }),
  );
  // A rating is kept under the reply's last message.
  const ratedId = messages.at(-1)?.id;
  const isListenedTo = useReadingOf(ratedId) !== undefined;
  const rating = ratedId === undefined ? undefined : ratedReplies?.[ratedId];

  const { elapsedDuration, latestCreatedAt, messageText, modelsUsed, sources } =
    useMemo(() => {
      const seenSourceIds = new Set<string>();
      const allSources: (
        | SessionMessagePart.SourceDocumentPart
        | SessionMessagePart.SourceUrlPart
      )[] = [];
      const textParts: string[] = [];
      let latestDate: Date | undefined;

      for (const message of messages) {
        for (const part of message.parts) {
          if (
            (part.type === "source-document" || part.type === "source-url") &&
            !seenSourceIds.has(part.sourceId)
          ) {
            seenSourceIds.add(part.sourceId);
            allSources.push(part);
          }
          // Each text part is a separately rendered block. Retain that
          // separation when copying, and skip blocks the transcript omits.
          if (part.type === "text") {
            const text = part.text.trim();
            if (text) {
              textParts.push(text);
            }
          }
        }

        if (!latestDate || message.metadata.createdAt > latestDate) {
          latestDate = message.metadata.createdAt;
        }
      }

      const firstCreatedAt = messages[0]?.metadata.createdAt;
      const lastMessage = messages.at(-1);
      // A call the app's quit cut off ends after its step did: the quit
      // records when the app closed on the call, not on the message.
      const lastEndedAt = [
        lastMessage?.metadata.endedAt ?? lastMessage?.metadata.finishedAt,
        ...messages.flatMap((message) =>
          message.parts.flatMap((part) =>
            part.metadata.endedAt instanceof Date
              ? [part.metadata.endedAt]
              : [],
          ),
        ),
      ].reduce<Date | undefined>(
        (latest, at) => (at && (!latest || at > latest) ? at : latest),
        undefined,
      );

      const elapsed =
        firstCreatedAt && lastEndedAt
          ? lastEndedAt.getTime() - firstCreatedAt.getTime()
          : undefined;

      return {
        elapsedDuration: elapsed,
        latestCreatedAt: latestDate,
        messageText: textParts.join("\n\n"),
        modelsUsed: modelsAnswering(messages),
        sources: allSources,
      };
    }, [messages]);

  const handleCopy = async () => {
    // Written within the press, its HTML to follow: a clipboard write that
    // waits for anything first is no longer the person's.
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": replyHtml(messageText).then(
            (html) => new Blob([html], { type: "text/html" }),
          ),
          "text/plain": new Blob([messageText], { type: "text/plain" }),
        }),
      ]);
    } catch (error) {
      logger.error("Copying the reply as formatted text failed", error);
      await navigator.clipboard.writeText(messageText);
    }
  };

  // The messages that recorded files the reply handed over, which Undo is
  // asked about: more than one where a task's finish brought a follow-up.
  const handedOver = messages.filter((message) =>
    message.parts.some(
      (part) =>
        part.type === "data-fileVersions" && part.data.kind === undefined,
    ),
  );

  const generationDuration = messages.reduce(
    (sum, message) => sum + (message.metadata.msToFinish ?? 0),
    0,
  );
  const sourceIcons = groupBySite(extractUniqueUrls(sources)).slice(
    0,
    SOURCE_ICONS_SHOWN,
  );

  // On each part of the row rather than the row, since the errors' count stays
  // up while the rest waits for the pointer.
  const onHover =
    alwaysVisible || sources.length > 0 || rating !== undefined || isListenedTo
      ? "opacity-100"
      : "opacity-0 group-hover/assistant-turn:opacity-100";

  return (
    <>
      <Collapsible
        className="flex flex-col gap-2"
        onOpenChange={(open) => {
          releaseAutoScroll();
          setIsExpanded(open);
        }}
        open={isExpanded}
      >
        <div
          className={cn(
            // Positioned, for the details `useDropToFit` drops: the row keeps
            // to one line as it narrows, and the buttons always stay.
            "relative flex min-w-0 items-center gap-2 select-none",
            // `invisible` rather than an opacity of nought: a turn still being
            // written should not answer a click or a tab stop, and the row is
            // only here to hold the height.
            isTurnLive && "invisible",
          )}
          ref={rowRef}
        >
          {countsErrors && (
            <ReplyErrors
              chatId={chatId}
              errors={errors}
              sessionId={messages.at(-1)?.metadata.sessionId}
            />
          )}
          {/* The negative margins cancel the buttons' own padding so their icons
              still sit on the row's outer edges, not inset from them. */}
          <div className={cn("-mx-1 flex items-center", onHover)}>
            <Tooltip>
              <TooltipTrigger asChild>
                <CopyButton
                  className={SHARED.messageFooterButton}
                  data-copy-message=""
                  iconSize={MESSAGE_FOOTER_ICON_SIZE}
                  onCopy={handleCopy}
                />
              </TooltipTrigger>
              <TooltipContent>Copy message</TooltipContent>
            </Tooltip>
            {chatId !== undefined && ratedId !== undefined && messageText && (
              <ListenButton
                chatId={chatId}
                replyId={ratedId}
                text={messageText}
              />
            )}
            {onBranch && (
              <BranchFromReply
                at={latestCreatedAt}
                onBranch={onBranch}
                text={messageText}
              />
            )}
            {chatId !== undefined && ratedId !== undefined && (
              <RateReply chatId={chatId} messageId={ratedId} rating={rating} />
            )}
          </div>
          <div
            className={cn("relative flex min-w-0 flex-1", onHover)}
            ref={slotRef}
          >
            <div
              className="flex w-max items-center gap-2.5 text-xs whitespace-nowrap text-faint-foreground"
              ref={detailsRef}
            >
              {[
                sources.length > 0 && {
                  key: "sources",
                  node: (
                    <CollapsibleTrigger asChild>
                      {/* The negative margin cancels the button's own padding, so
                      the mid-dots on either side sit as far from its text as
                      they do from the plain text beside them. */}
                      <Button
                        className="-mx-2.5 font-normal text-faint-foreground"
                        size="xs"
                        variant="ghost-muted"
                      >
                        Sources
                        {sourceIcons.length > 0 && (
                          <span
                            aria-hidden
                            className="flex shrink-0 items-center gap-1"
                          >
                            {sourceIcons.map((site) => (
                              <SiteMark key={site.url} {...site} />
                            ))}
                          </span>
                        )}
                      </Button>
                    </CollapsibleTrigger>
                  ),
                },
                latestCreatedAt && {
                  detail: "time",
                  key: "time",
                  node: (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-default whitespace-nowrap">
                          <RelativeTime
                            date={latestCreatedAt}
                            tooltip={false}
                          />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="p-3 text-xs">
                        <div className="space-y-2">
                          {modelsUsed.flatMap((usage, index) =>
                            modelInfoRows(usage).map((row, at) => (
                              <TooltipRow key={`${index}-${at}`} {...row} />
                            )),
                          )}
                          {/* The time the reply took on the clock. Generation
                          time adds up every model call, and calls that ran
                          side by side make it longer than the wait. */}
                          {generationDuration > 0 &&
                            elapsedDuration != null && (
                              <TooltipRow
                                label="Total time:"
                                tabular
                                value={formatDuration(elapsedDuration)}
                              />
                            )}
                          {generationDuration > 0 && (
                            <TooltipRow
                              label="Generation time:"
                              tabular
                              value={formatDuration(generationDuration)}
                            />
                          )}
                          <TooltipRow
                            label="Sent:"
                            tabular
                            value={formatAbsoluteTime(latestCreatedAt)}
                          />
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  ),
                },
              ]
                .filter((item) => item !== false && item !== undefined)
                .map(({ detail, key, node }, index, items) => (
                  // The dots sit on the side of each item that faces the
                  // middle, the first's after it and the rest's before them, so
                  // the first or the last drops with its dot.
                  <span
                    className="flex items-center gap-2.5"
                    data-footer-detail={detail}
                    key={key}
                  >
                    {index > 1 && <span aria-hidden>·</span>}
                    {node}
                    {index === 0 && items.length > 1 && (
                      <span aria-hidden>·</span>
                    )}
                  </span>
                ))}
            </div>
          </div>
          {chatId !== undefined &&
            handedOver.length > 0 && (
              // At the far end, apart from Copy and Branch: the one button
              // here that changes files.
              <div className={cn("-mr-1 shrink-0", onHover)}>
                <UndoReplyFiles
                  chatId={chatId}
                  messageIds={handedOver.map(({ id }) => id)}
                />
              </div>
            )}
        </div>

        {/* Only while open: closed, Radix still mounts the content's box and
            reads its computed style and size, which every turn pays as a long
            chat's turns mount. */}
        {sources.length > 0 && isExpanded && (
          <CollapsibleContent>
            <div className="mt-2 space-y-2 pl-1">
              {sources.map((source) => {
                if (source.type === "source-url") {
                  return (
                    <SourceLink
                      key={source.metadata.id}
                      title={source.title}
                      url={source.url}
                    />
                  );
                }

                return (
                  <div
                    className="flex items-center gap-2 text-sm"
                    key={source.metadata.id}
                  >
                    <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-foreground">
                        {source.title}
                      </span>
                      {(source.filename || source.mediaType) && (
                        <span className="truncate text-xs text-muted-foreground">
                          {source.filename && source.mediaType
                            ? `${source.filename} • ${source.mediaType}`
                            : source.filename || source.mediaType}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CollapsibleContent>
        )}
      </Collapsible>
    </>
  );
}

/**
 * What the row lets go of as it narrows, first to last: when the reply was
 * sent, whose card says the rest about it, and Undo's label.
 */
const DROP_ORDER = ["[data-footer-detail='time']", "[data-undo-label]"];

/** The most source icons the Sources button shows; the list it opens has every one. */
const SOURCE_ICONS_SHOWN = 3;

function extractUniqueUrls(
  sources: (
    | SessionMessagePart.SourceDocumentPart
    | SessionMessagePart.SourceUrlPart
  )[],
): string[] {
  const urls = new Set<string>();
  for (const source of sources) {
    if (source.type === "source-url") {
      try {
        const urlObj = new URL(source.url);
        urls.add(urlObj.origin);
      } catch {
        urls.add(source.url);
      }
    }
  }
  return [...urls];
}
