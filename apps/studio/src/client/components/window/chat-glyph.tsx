import { hasRunLeft } from "@/client/lib/schedule-times";
import { type ChatId } from "@instrument-org/workspace/client";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { GitBranchIcon } from "@phosphor-icons/react/GitBranch";
import { PauseCircleIcon } from "@phosphor-icons/react/PauseCircle";
import { useQuery } from "@tanstack/react-query";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";

const TYPE_ICONS = {
  branch: GitBranchIcon,
  chat: ChatCircleIcon,
  paused: PauseCircleIcon,
  scheduled: ClockIcon,
} as const;

/**
 * What kind of chat it is: one with a schedule that has a run left, paused or
 * not, else a branch of another chat, else a plain chat.
 */
export function chatTypeOf(
  chat: Pick<Chat, "branched" | "schedule"> | undefined,
): keyof typeof TYPE_ICONS {
  const schedule = chat?.schedule;
  if (hasRunLeft(schedule, Date.now())) {
    return schedule.paused ? "paused" : "scheduled";
  }
  return chat?.branched ? "branch" : "chat";
}

/**
 * The icon that says what kind of chat it is, whatever the chat's state: the
 * clock while its schedule has a run left, or the pause circle while that
 * schedule is paused, the branch its "Branched from" line wears when it is a
 * branch of another, else the bubble.
 */
export function ChatTypeIcon({
  chat,
  className,
}: {
  chat: Pick<Chat, "branched" | "schedule"> | undefined;
  className?: string;
}) {
  const type = chatTypeOf(chat);
  const Icon = TYPE_ICONS[type];
  return <Icon className={className} data-chat-type={type} />;
}

/** A chat's type icon by its id, read from the list the window already holds, never fetching it. */
export function ChatGlyph({
  chat,
  className,
}: {
  chat: ChatId | undefined;
  className?: string;
}) {
  const { data: listed } = useQuery({
    ...chatListOptions(),
    enabled: false,
    select: (chats) => {
      const found = chats.find((each) => each.id === chat);
      return found && { branched: found.branched, schedule: found.schedule };
    },
  });
  return <ChatTypeIcon chat={listed} className={className} />;
}
