import { type ChatId } from "@instrument-org/workspace/client";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { GitBranchIcon } from "@phosphor-icons/react/GitBranch";
import { useQuery } from "@tanstack/react-query";

import { chatListOptions } from "./chat-list-query";

/**
 * A chat's icon: the bubble, or the branch the chat's "Branched from" line
 * wears when it is a branch of another, so a branch beside the chat it came
 * from tells itself apart. Read from the list the window already holds,
 * never fetching it.
 */
export function ChatGlyph({
  chat,
  className,
}: {
  chat: ChatId;
  className?: string;
}) {
  const isBranch =
    useQuery({
      ...chatListOptions(),
      enabled: false,
      select: (chats) =>
        chats.some((listed) => listed.id === chat && listed.branched),
    }).data ?? false;
  return isBranch ? (
    <GitBranchIcon className={className} />
  ) : (
    <ChatCircleIcon className={className} />
  );
}
