import {
  type SessionTag,
  type StoreId,
  type ChatId,
} from "@instrument-org/workspace/client";
import { skipToken } from "@tanstack/react-query";

import { useChatActivity } from "./use-chat-activity";

const NONE_WAITING: readonly { id: string; prompt: string }[] = [];

/** Derives agent status for a specific session within a task. */
export function useAgentSessionStatus({
  id,
  sessionId,
}: {
  id: ChatId;
  sessionId: StoreId.Session | typeof skipToken | undefined;
}) {
  const { data: taskActivity } = useChatActivity({ id });
  const sessionActors = taskActivity?.sessionActors ?? [];

  // The activity lists only sessions whose agent is alive, its tasks' included.
  const isChatAlive = sessionActors.length > 0;
  const isChatRunning = sessionActors.some((actor) =>
    isSessionRunning(actor.tags),
  );

  // The chat's own turn or a task's: either way what the chat is doing stands
  // still until there is room on the disk.
  const roomWait = sessionActors.find(
    (actor) => actor.waitsForRoom,
  )?.waitsForRoom;

  if (!sessionId || sessionId === skipToken) {
    return {
      isAgentAlive: false,
      isAgentRunning: false,
      isChatAlive,
      isChatRunning,
      roomWait,
      whenDone: NONE_WAITING,
    };
  }

  const tags = getSessionTags({ sessionActors, sessionId });

  return {
    isAgentAlive: isSessionAlive(tags),
    isAgentRunning: isSessionRunning(tags),
    isChatAlive,
    isChatRunning,
    roomWait,
    // The messages the person sent to go once the session's agent is done.
    whenDone:
      sessionActors.find((actor) => actor.sessionId === sessionId)?.whenDone ??
      NONE_WAITING,
  };
}

function getSessionTags({
  sessionActors,
  sessionId,
}: {
  sessionActors: { sessionId: StoreId.Session; tags: SessionTag[] }[];
  sessionId: StoreId.Session;
}) {
  return sessionActors.find((a) => a.sessionId === sessionId)?.tags ?? [];
}

function isSessionAlive(tags: SessionTag[]) {
  return tags.includes("agent.alive");
}

function isSessionRunning(tags: SessionTag[]) {
  return tags.includes("agent.running");
}
