import { type ChatId } from "@instrument-org/workspace/client";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { useQuery } from "@tanstack/react-query";

import { chatListOptions } from "./chat-list-query";

/**
 * A chat's glyph wherever it stands: the clock while it runs on a schedule,
 * else the plain bubble the Chats list wears.
 */
export function ChatGlyph({
  chat,
  className,
}: {
  chat: ChatId | undefined;
  className?: string;
}) {
  const { data } = useQuery(chatListOptions());
  const isScheduled =
    chat !== undefined &&
    data?.some((each) => each.id === chat && each.schedule) === true;
  return isScheduled ? (
    <ClockIcon className={className} />
  ) : (
    <ChatCircleIcon className={className} />
  );
}
