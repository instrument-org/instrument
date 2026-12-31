import {
  isAllDictated,
  stripDictatedMarks,
} from "@instrument-org/shared/dictated-text";
import { easeHeight } from "@/client/lib/ease-height";
import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "@/client/lib/styles";
import { cn } from "@/client/lib/utils";
import { renderPastedAsText } from "@instrument-org/shared/pasted-text";
import { renderSkillMentionsAsText } from "@instrument-org/shared/skill-mention";
import {
  type SessionMessageDataPart,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";
import { ArrowUpIcon } from "@phosphor-icons/react/ArrowUp";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react/ArrowUUpLeft";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { MicrophoneIcon } from "@phosphor-icons/react/Microphone";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { debounce } from "radashi";
import { memo, type ReactNode, useEffect, useRef, useState } from "react";

import { CopyButton } from "./copy-button";
import { splitQuotes } from "@/shared/message-quotes";

import { decideAnswerSummary } from "./reply-blocks/decide-answer-text";
import { SkillMentionText } from "./skill-mention-text";
import { useKeptOpen } from "./transcript/kept-open";
import { useReleaseAutoScroll } from "./transcript-scroll-context";
import { Collapsible, CollapsibleTrigger } from "./ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

// The height a collapsed message clamps to: fifteen and a half of its
// 22px lines, so the cut lands in the middle of a line rather than between two,
// where a clipped message would read as one that simply ended. One constant
// rather than a class and a number, because the height the bubble clamps at and
// the height the overflow check measures against have to be the same: a
// message taller than one and shorter than the other gets a fade and a
// click-to-expand target over text that was never cut off.
const COLLAPSED_MAX_HEIGHT_PX = 341;

// The row under the message that opens or closes it, the same in both states so
// the control stays where the reader last found it.
const TOGGLE_ROW_CLASS =
  "flex w-full cursor-pointer items-center justify-center gap-1 pt-2 text-xs text-muted-foreground hover:text-foreground";

// Each tone's fill, and the fade over a clipped message's last lines in it.
// The brand's tint is rebuilt light and soft from its hue since no token of
// the scale sits there.
const TONES = {
  chat: {
    fade: "from-gray-200 to-gray-200/0 dark:from-gray-800 dark:to-gray-800/0",
    fill: "bg-gray-200 dark:bg-gray-800",
  },
  you: {
    fade: "from-[oklch(from_var(--color-brand-500)_0.85_0.05_h)] to-[oklch(from_var(--color-brand-500)_0.85_0.05_h/0)] dark:from-[oklch(from_var(--color-brand-500)_0.36_0.06_h)] dark:to-[oklch(from_var(--color-brand-500)_0.36_0.06_h/0)]",
    fill: "bg-[oklch(from_var(--color-brand-500)_0.85_0.05_h)] dark:bg-[oklch(from_var(--color-brand-500)_0.36_0.06_h)]",
  },
};

/**
 * What a message the agent has not read offers beside it: Undo send, which
 * takes it back into the reply box, and Stop and send, which ends the step it
 * waits on. Nothing when it offers neither.
 */
export function WaitingMessageButtons({
  onSendNow,
  onUndoSend,
}: {
  onSendNow?: () => void;
  onUndoSend?: () => void;
}) {
  return (
    <>
      {onUndoSend && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Undo send"
              className={SHARED.messageFooterButton}
              onClick={onUndoSend}
              type="button"
            >
              <ArrowUUpLeftIcon size={MESSAGE_FOOTER_ICON_SIZE} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Undo send</TooltipContent>
        </Tooltip>
      )}
      {onSendNow && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Stop and send"
              className={SHARED.messageFooterButton}
              onClick={onSendNow}
              type="button"
            >
              <ArrowUpIcon size={MESSAGE_FOOTER_ICON_SIZE} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Stop and send</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}

export const UserMessage = memo(function UserMessage({
  isOverMessage = false,
  isQueued = false,
  listAnswer,
  onEdit,
  onSendNow,
  onUndoSend,
  part,
}: {
  /** Another message of its stack stands right under it. */
  isOverMessage?: boolean;
  /** The agent has yet to read it. */
  isQueued?: boolean;
  /** The list it answers, which shows every line itself, so only the button's words and a count are drawn. */
  listAnswer?: SessionMessageDataPart.ListAnswerDataPart | undefined;
  /** Opens the message for editing; none where it can't be edited. */
  onEdit?: () => void;
  /** Stops the step the message waits on and sends it; only while it is queued. */
  onSendNow?: () => void;
  /** Takes the message back into the reply box; only while it is queued. */
  onUndoSend?: () => void;
  part: SessionMessagePart.TextPart;
}) {
  return (
    <div className="group flex w-full flex-col items-end">
      <MessageBubble
        isOverMessage={isOverMessage}
        isQueued={isQueued}
        onEdit={onEdit}
        onSendNow={onSendNow}
        onUndoSend={onUndoSend}
        shown={
          listAnswer && <ListAnswerWords answer={listAnswer} text={part.text} />
        }
        text={part.text}
        tone="you"
      />
      {isAllDictated(part.text) && (
        <div className="mt-1 flex items-center gap-1 pr-1 text-xs text-faint-foreground">
          <MicrophoneIcon className="size-3.5" />
          <span>Dictated</span>
        </div>
      )}
    </div>
  );
});

/** The answer to a list, in the button's words over how much was selected. */
function ListAnswerWords({
  answer,
  text,
}: {
  answer: SessionMessageDataPart.ListAnswerDataPart;
  text: string;
}) {
  const { act, facts } = decideAnswerSummary(text, answer);
  return (
    <>
      {act}
      {facts && (
        <div className="text-[13px] leading-5 text-foreground/70">{facts}</div>
      )}
    </>
  );
}

/**
 * Words sent into a session, on the sender's side: yours in the brand's tint,
 * the chat's to a task in gray. Links, paths and skills read as they do in the
 * composer, and a long message clips with Show more.
 */
export function MessageBubble({
  isOverMessage = false,
  isQueued = false,
  onEdit,
  onSendNow,
  onUndoSend,
  shown,
  text: messageText,
  tone,
}: {
  /** Another message of its stack stands right under it, so its last corner is round. */
  isOverMessage?: boolean;
  /** Faded until the agent reads it, and brightens as it does. */
  isQueued?: boolean;
  onEdit?: () => void;
  onSendNow?: () => void;
  onUndoSend?: () => void;
  /** Drawn in place of the words, which are still what Copy takes. */
  shown?: ReactNode;
  text: string;
  tone: keyof typeof TONES;
}) {
  const releaseAutoScroll = useReleaseAutoScroll();
  const [isExpanded = false, setIsExpanded] = useKeptOpen(`bubble:${tone}`);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const parts = splitQuotes(messageText);

  const handleCopy = async () => {
    // Copy what is on screen. Neither form round trips back into the composer
    // as a token, so the serialized one is only noise to whoever pastes it.
    // A paste goes as its words, which is what the token stands for.
    await navigator.clipboard.writeText(
      stripDictatedMarks(
        renderSkillMentionsAsText(renderPastedAsText(messageText)),
      ),
    );
  };

  useEffect(() => {
    const element = contentRef.current;
    if (!element) {
      return;
    }

    // `scrollHeight` is the full content height under either clamp, so this
    // answers the same question expanded or collapsed without borrowing the
    // element's styles to measure through.
    const checkOverflow = () => {
      setIsOverflowing(element.scrollHeight > COLLAPSED_MAX_HEIGHT_PX);
    };

    const debouncedCheckOverflow = debounce({ delay: 100 }, checkOverflow);
    // The observer's first delivery comes with the frame's own layout, so it
    // answers at once without forcing one as the message mounts; later ones
    // wait out a resize.
    let isFirst = true;
    const resizeObserver = new ResizeObserver(() => {
      if (isFirst) {
        isFirst = false;
        checkOverflow();
      } else {
        debouncedCheckOverflow();
      }
    });
    resizeObserver.observe(element);

    return () => {
      resizeObserver.disconnect();
    };
  }, [messageText]);

  return (
    <>
      {/* The bubble's row, full width so the bubble's share is of the column,
          with its buttons in the room beside it, showing while the pointer is on the
          row and holding its place either way, so the bubble never moves. */}
      <div className="group/bubble-row flex w-full items-end justify-end gap-1">
        <div
          className="flex shrink-0 items-center pb-2 opacity-0 group-hover/bubble-row:opacity-100 focus-within:opacity-100"
          data-message-actions=""
        >
          {onEdit && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-label="Edit message"
                  className={SHARED.messageFooterButton}
                  onClick={onEdit}
                  type="button"
                >
                  <PencilSimpleIcon size={MESSAGE_FOOTER_ICON_SIZE} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Edit message</TooltipContent>
            </Tooltip>
          )}
          <WaitingMessageButtons
            onSendNow={onSendNow}
            onUndoSend={onUndoSend}
          />
          {!isQueued && (
            <CopyButton
              className={SHARED.messageFooterButton}
              data-copy-message=""
              iconSize={MESSAGE_FOOTER_ICON_SIZE}
              label="Copy message"
              onCopy={handleCopy}
              tooltip="Copy message"
            />
          )}
        </div>
        <div
          data-sent-bubble=""
          className={cn(
            "relative max-w-[80%] rounded-2xl px-3.5 py-2 text-foreground transition-opacity",
            TONES[tone].fill,
            !isOverMessage && "rounded-br-md",
            isQueued && "opacity-60",
          )}
        >
          <Collapsible
            onOpenChange={(open) => {
              easeHeight(contentRef.current, {
                change: () => {
                  releaseAutoScroll();
                  setIsExpanded(open);
                },
                opens: open,
              });
            }}
            open={isExpanded}
          >
            <div className="relative">
              {/* Opened, a message shows whole up to about eighty lines, so
                  only a pasted log or file scrolls inside the transcript's own
                  scroll. */}
              <div
                className={cn(
                  // A quote's card sits past the words on both sides, and
                  // on top as well when it opens the message.
                  "has-data-quote:-mx-2 has-data-quote:px-2",
                  parts[0] && "quote" in parts[0] && "-mt-0.5",
                  isExpanded
                    ? "max-h-400 overflow-y-auto scroll-fade-y"
                    : "overflow-hidden",
                )}
                data-slot="user-message-content"
                ref={contentRef}
                style={
                  isExpanded
                    ? undefined
                    : { maxHeight: COLLAPSED_MAX_HEIGHT_PX }
                }
              >
                {/* Code at the size the reply box draws it, whose words are smaller. */}
                <div className="text-[15px] leading-5.5 break-words whitespace-pre-wrap [&_.message-code]:text-[12.6px]!">
                  {shown ??
                    parts.map((part, index) =>
                      "quote" in part ? (
                        <div
                          className={cn(
                            "-mx-2 flex gap-2.5 rounded-[10px] bg-black/6 p-2.5 text-[13px] leading-[22px] text-foreground/75 dark:bg-black/20",
                            index > 0 && "mt-2",
                            index === parts.length - 1 ? "mb-0.5" : "mb-2",
                          )}
                          data-quote=""
                          key={index}
                        >
                          <span className="w-[3px] shrink-0 rounded-full bg-foreground/25" />
                          <span className="min-w-0">{part.quote}</span>
                        </div>
                      ) : (
                        part.words !== "" && (
                          <SkillMentionText key={index} text={part.words} />
                        )
                      ),
                    )}
                </div>
              </div>

              {/* Over the text rather than the bubble's edge, so the last lines
                  visibly thin out above the row that says there is more. */}
              {!isExpanded && isOverflowing && (
                <div
                  className={cn(
                    "pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-t",
                    TONES[tone].fade,
                  )}
                />
              )}
            </div>

            {(isExpanded || isOverflowing) && (
              <CollapsibleTrigger asChild>
                {/* A row anyone can see, named by its own text. Closed, its
                  `after` stretches over the whole bubble so a press anywhere on
                  the clipped message expands it too. The bubble is the
                  positioned ancestor that box fills, so the row itself must not
                  be. */}
                <button
                  className={cn(
                    TOGGLE_ROW_CLASS,
                    !isExpanded && "after:absolute after:inset-0",
                  )}
                  data-slot={
                    isExpanded ? "user-message-collapse" : "user-message-expand"
                  }
                  type="button"
                >
                  <span>{isExpanded ? "Show less" : "Show more"}</span>
                  <CaretDownIcon
                    className={cn(
                      "size-3 transition-[rotate] duration-200 ease-out motion-reduce:transition-none",
                      isExpanded && "-rotate-180",
                    )}
                  />
                </button>
              </CollapsibleTrigger>
            )}
          </Collapsible>
        </div>
      </div>
    </>
  );
}
