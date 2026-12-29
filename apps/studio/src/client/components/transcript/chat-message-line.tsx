import { type TurnRow } from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";

import { cn } from "@/client/lib/utils";

import { ChatLineIcon } from "../chat-line";
import { useReleaseAutoScroll } from "../transcript-scroll-context";
import { Fold } from "../ui/fold";
import { ChatGlyph } from "../window/chat-glyph";
import { ChatTitleLink } from "./chat-title-link";
import { useKeptOpen } from "./kept-open";

/**
 * A message the agent sent to another chat, on one line: the line opens onto
 * the message in place, and the other chat's title in it opens that chat.
 */
export function ChatMessageLine({
  row,
}: {
  row: Extract<TurnRow, { kind: "chat-message" }>;
}) {
  const { chat, text, title } = row.message;
  const [isOpen = false, setIsOpen] = useKeptOpen(row.id);
  const releaseAutoScroll = useReleaseAutoScroll();
  return (
    <div className="flex min-w-0 flex-col" data-slot="chat-message-line">
      <div className="relative -mx-1.5 flex h-7 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm text-muted-foreground select-none hover:bg-foreground/5">
        {/* Under the words, so the title in them is a link of its own. */}
        <button
          aria-expanded={isOpen}
          aria-label={`Message to ${title}`}
          className="absolute inset-0 cursor-default rounded-md"
          onClick={() => {
            releaseAutoScroll();
            setIsOpen(!isOpen);
          }}
          type="button"
        />
        <ChatLineIcon className="pointer-events-none relative">
          <ChatGlyph chat={chat} />
        </ChatLineIcon>
        <span className="pointer-events-none relative min-w-0 truncate">
          Messaged another chat,{" "}
          <ChatTitleLink
            chat={chat}
            className="pointer-events-auto"
            title={title}
          />
        </span>
        <CaretRightIcon
          className={cn(
            "pointer-events-none relative -ml-0.5 size-3 shrink-0 text-faint-foreground transition duration-150",
            isOpen && "rotate-90",
          )}
        />
      </div>
      <Fold isOpen={isOpen}>
        <p className="mt-1 mb-2 ml-2 border-l border-border pl-4 text-sm leading-5 wrap-break-word whitespace-pre-wrap">
          {text}
        </p>
      </Fold>
    </div>
  );
}
