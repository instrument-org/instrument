import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  type ReplyRating,
} from "@instrument-org/workspace/client";
import { ThumbsDownIcon } from "@phosphor-icons/react/ThumbsDown";
import { ThumbsUpIcon } from "@phosphor-icons/react/ThumbsUp";

import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "../lib/styles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const ANSWERS: readonly {
  Icon: typeof ThumbsUpIcon;
  label: string;
  rating: ReplyRating;
}[] = [
  { Icon: ThumbsUpIcon, label: "Good Result", rating: "good" },
  { Icon: ThumbsDownIcon, label: "Bad Result", rating: "bad" },
];

/**
 * The footer's rate button: both thumbs in one, which opens Good Result and
 * Bad Result. Either opens Send feedback with its tag picked, so nothing
 * leaves until the person sends it; once they have, the button shows their
 * answer in its color, and a click asks again.
 */
export function RateReply({
  chatId,
  messageId,
  rating,
}: {
  chatId: ChatId;
  /** The reply's last message, which the rating is kept under. */
  messageId: string;
  /** What this device sent about the reply, if anything. */
  rating: ReplyRating | undefined;
}) {
  const ask = (answer: ReplyRating) => {
    openReportDialog(
      feedbackReport({
        chatId,
        onSent: () => {
          rpcClient.workspace.chats.rateReply
            .call({ id: chatId, messageId, rating: answer })
            .catch((error: unknown) => {
              toast.error("Couldn’t save your rating", { cause: error });
            });
        },
        surface: "reply-rating",
        tag: answer,
      }),
    );
  };
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              aria-label="Rate this reply"
              className={cn(
                SHARED.messageFooterButton,
                "data-[state=open]:bg-muted/50 data-[state=open]:text-foreground",
              )}
              type="button"
            >
              {rating === "good" ? (
                <ThumbsUpIcon
                  className="text-brand-text"
                  data-rating="good"
                  size={MESSAGE_FOOTER_ICON_SIZE}
                  weight="duotone"
                />
              ) : rating === "bad" ? (
                <ThumbsDownIcon
                  className="text-destructive"
                  data-rating="bad"
                  size={MESSAGE_FOOTER_ICON_SIZE}
                  weight="duotone"
                />
              ) : (
                <ThumbsUpDownGlyph />
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Rate this reply</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" side="top">
        {ANSWERS.map(({ Icon, label, rating: answer }) => (
          <DropdownMenuItem
            key={answer}
            onSelect={() => {
              ask(answer);
            }}
          >
            <Icon />
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Phosphor's thumb, cuff and all, twice: up at the left, down at the right
 * and lower. The cuffs are what read as thumbs at this size, so the pair runs
 * wider than the footer's other icons rather than dropping them. Drawn on
 * Phosphor's 256 grid, each thumb 8px tall with the 1px line of its icons.
 */
function ThumbsUpDownGlyph() {
  const height = MESSAGE_FOOTER_ICON_SIZE;
  const thumbHeight = 8;
  const scale = thumbHeight / 184;
  const thumb = (x: number, y: number, down: boolean) => (
    <g
      transform={`translate(${x} ${y}) scale(${scale}) translate(-24 -24)${down ? " rotate(180 128 116)" : ""}`}
    >
      <path d="M32,104H80V208H32A8,8 0 0 1 24,200V112A8,8 0 0 1 32,104Z" />
      <path d="M80,104L120,24A32,32 0 0 1 152,56V80H216A16,16 0 0 1 231.87,98L219.87,194A16,16 0 0 1 204,208H80" />
    </g>
  );
  return (
    <svg
      aria-hidden
      fill="none"
      height={height}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1 / scale}
      viewBox={`0 0 20 ${height}`}
      width={20}
    >
      {thumb(0.5, 0.5, false)}
      {thumb(10.45, 5.5, true)}
    </svg>
  );
}
