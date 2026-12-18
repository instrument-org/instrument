import { ChatsIcon } from "@phosphor-icons/react/Chats";

import { type Chat } from "./chats";

/**
 * How long a chat is, as two bubbles and the number of its messages, so two
 * chats with the same name tell apart at a glance. Two bubbles, since the one
 * bubble leading a row marks the chat itself. Nothing before a message is
 * saved.
 */
export function ChatMessageCount({ chat }: { chat: Chat }) {
  const count = chat.messageCount;
  if (count === 0) {
    return null;
  }
  const words = `${count} ${count === 1 ? "message" : "messages"}`;
  return (
    <span
      aria-label={words}
      className="flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums"
      role="img"
      title={words}
    >
      <ChatsIcon className="size-3.25" />
      {count}
    </span>
  );
}
