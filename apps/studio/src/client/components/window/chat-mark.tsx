import { ChatAskIcon } from "@/client/components/icons/chat-ask-icon";
import { ChatStoppedIcon } from "@/client/components/icons/chat-stopped-icon";
import { Spinner } from "@/client/components/ui/spinner";
import { type Chat } from "@/client/components/window/chats";
import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { cn } from "@/client/lib/utils";
import { type ReactNode, type Ref } from "react";

/**
 * The green dot on a chat's icon while the chat has something not yet seen,
 * and only then: work is a spinner in the icon's place (`ChatMarkIcon`), and a question
 * waiting on the person is the icon's to say (`ChatAskIcon`), so a chat can
 * be unread and asking, or unread and at work, at once. `ref` is for
 * `useDotArrival`, which springs in a chat's dot as it turns unread.
 */
export function ChatMarkDot({
  className,
  ref,
}: {
  className?: string;
  ref?: Ref<HTMLSpanElement>;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-0.5 -right-1 size-2.5 rounded-full bg-brand-500",
        className,
      )}
      data-chat-mark="unread"
      ref={ref}
    />
  );
}

/** Whether a chat is at work: its turn runs and no question waits on the person. */
export function isAtWork(
  chat: Pick<Chat, "status" | "working"> | undefined,
): boolean {
  return chat?.working === true && !isAsking(chat);
}

/**
 * Whether a chat's icon is the asking bubble wherever it stands: the chat
 * waits on the person, read or not, on screen or not.
 */
export function isAsking(chat: Pick<Chat, "status"> | undefined): boolean {
  return chat?.status === "waiting";
}

/** Whether a chat's last turn stopped short: it failed, or ran into a limit. */
function isStopped(chat: Pick<Chat, "status"> | undefined): boolean {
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
 * command menu), with the unread dot on its corner. The icon is cut away
 * around the dot, so the two read apart on any background. The dot springs
 * in as the chat turns unread while the icon is on screen. `isWorking` puts
 * the app's spinner in the icon's place, thin and in the ink the icon sits in;
 * it turns by a transform on its own layer, so nothing repaints for it.
 */
export function ChatMarkIcon({
  icon,
  isUnread,
  isWorking = false,
}: {
  icon: ReactNode;
  isUnread: boolean;
  isWorking?: boolean;
}) {
  const { dotRef } = useDotArrival(isUnread);
  const drawn = isWorking ? (
    // Hidden from screen readers as the dot is: the row's words say it.
    <span
      aria-hidden
      className="grid size-4 shrink-0 place-items-center"
      data-chat-working=""
    >
      <Spinner className="size-3.5" delay={0} thickness={1.5} />
    </span>
  ) : (
    icon
  );
  if (!isUnread) {
    return drawn;
  }
  return (
    <span className="relative flex shrink-0">
      <span className="flex mask-[radial-gradient(circle_5.5px_at_100%_2px,transparent_5px,black)]">
        {drawn}
      </span>
      <ChatMarkDot className="size-2" ref={dotRef} />
    </span>
  );
}
