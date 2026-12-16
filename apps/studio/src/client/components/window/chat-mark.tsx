import { ChatAskIcon } from "@/client/components/icons/chat-ask-icon";
import { ChatStoppedIcon } from "@/client/components/icons/chat-stopped-icon";
import { type Chat } from "@/client/components/window/chats";
import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { cn } from "@/client/lib/utils";
import { type ReactNode, type Ref } from "react";

/** What a chat's dot says: something in it is not yet seen, or it is at work. */
export type ChatDot = "unread" | "working";

/**
 * The dot on a chat's icon: still green while the chat has something not yet seen,
 * pulsing green while it works. A question waiting on the person is the
 * icon's to say (`ChatAskIcon`), so a chat can be unread and asking at once.
 * `ref` is for `useDotArrival`, which springs in a chat's dot as it turns
 * unread.
 */
export function ChatMarkDot({
  className,
  mark,
  ref,
}: {
  className?: string;
  mark: ChatDot;
  ref?: Ref<HTMLSpanElement>;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-0.5 -right-1 size-2.5 rounded-full",
        mark === "unread" && "bg-brand-500",
        className,
      )}
      data-chat-mark={mark}
      ref={ref}
    >
      {mark === "working" && (
        <span className="absolute inset-0 rounded-full bg-brand-500 motion-safe:animate-pulse" />
      )}
    </span>
  );
}

/**
 * The dot a chat's mark wears: with `isWorkShown`, the pulse of a chat at
 * work, else green for something not yet seen. A chat with a question waiting
 * is not at work.
 */
export function chatDotOf(
  chat: Pick<Chat, "status" | "unread" | "working"> | undefined,
  { isWorkShown = false }: { isWorkShown?: boolean } = {},
): ChatDot | undefined {
  if (isWorkShown && chat?.working === true && !isAsking(chat)) {
    return "working";
  }
  return chat?.unread === true ? "unread" : undefined;
}

/**
 * Whether a chat's icon is the asking bubble wherever it stands: the chat
 * waits on the person, read or not, on screen or not.
 */
export function isAsking(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "waiting";
}

/** Whether a chat's last turn stopped short: it failed, or ran into a limit. */
export function isStopped(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "failed" || chat?.status === "limited";
}

/**
 * The icon that stands in for a chat's plain bubble while its state is the
 * icon's to say, wherever the chat is drawn: the asking bubble while it waits
 * on the person, the stopped one once its last turn failed or ran into a
 * limit.
 */
export function chatStateIcon(
  chat: Pick<Chat, "status"> | undefined,
  className?: string,
): ReactNode {
  if (isAsking(chat)) {
    return <ChatAskIcon className={className} />;
  }
  return isStopped(chat) ? (
    <ChatStoppedIcon className={className} />
  ) : undefined;
}

/**
 * One chat's icon wherever it stands for the chat (its tab in a strip, its
 * mark in a sidebar row, its row of the bookmarks bar's Chats menu or of the
 * command menu), with its dot on the corner. The icon is cut away around the dot, so
 * the two read apart on any background. The dot springs in as the chat turns
 * unread while the icon is on screen.
 */
export function ChatMarkIcon({
  dot,
  icon,
}: {
  dot: ChatDot | undefined;
  icon: ReactNode;
}) {
  const { dotRef } = useDotArrival(dot === "unread");
  if (!dot) {
    return icon;
  }
  return (
    <span className="relative flex shrink-0">
      <span className="flex mask-[radial-gradient(circle_5.5px_at_100%_2px,transparent_5px,black)]">
        {icon}
      </span>
      <ChatMarkDot className="size-2" mark={dot} ref={dotRef} />
    </span>
  );
}
