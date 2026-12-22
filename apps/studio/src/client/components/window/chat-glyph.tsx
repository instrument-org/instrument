import { featuresAtom } from "@/client/atoms/features";
import { hasRunLeft } from "@/client/lib/schedule-times";
import { type ChatId } from "@instrument-org/workspace/client";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { GitBranchIcon } from "@phosphor-icons/react/GitBranch";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { chatListOptions } from "./chat-list-query";

/**
 * A chat's icon: the clock while its schedule has a run left, the branch the
 * chat's "Branched from" line wears when it is a branch of another, so a
 * branch beside the chat it came from tells itself apart, else the bubble.
 * Read from the list the window already holds, never fetching it.
 */
export function ChatGlyph({
  chat,
  className,
}: {
  chat: ChatId | undefined;
  className?: string;
}) {
  const isOn = useAtomValue(featuresAtom).scheduled_chats;
  const kind =
    useQuery({
      ...chatListOptions(),
      enabled: false,
      select: (chats) => {
        const listed = chats.find((each) => each.id === chat);
        if (isOn && listed && hasRunLeft(listed.schedule, Date.now())) {
          return "scheduled";
        }
        return listed?.branched ? "branch" : "chat";
      },
    }).data ?? "chat";
  if (kind === "scheduled") return <ClockIcon className={className} />;
  return kind === "branch" ? (
    <GitBranchIcon className={className} />
  ) : (
    <ChatCircleIcon className={className} />
  );
}
