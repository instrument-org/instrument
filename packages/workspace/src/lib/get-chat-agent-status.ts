import { ok } from "neverthrow";

import { type Workspace } from "./workspace";
import {
  type SessionTag,
  type ChatAgentStatus,
} from "../schemas/chat-agent-status";
import { type ChatId } from "../schemas/chat-id";
import { shownWhenDone } from "./chat/when-done";

export function getChatAgentStatus({
  id,
  workspaceRef,
}: {
  id: ChatId;
  workspaceRef: Workspace;
}) {
  const sessionRefs = workspaceRef.sessionRefsByChatId.get(id) ?? [];
  const sessionActors = sessionRefs.map((sessionRef) => {
    const sessionSnapshot = sessionRef.getSnapshot();
    const { whenDone } = sessionSnapshot.context;
    return {
      sessionId: sessionSnapshot.context.sessionId,
      // Casting shouldn't be necessary, but only .hasTag() accept proper types
      tags: [...sessionSnapshot.tags] as SessionTag[],
      ...(whenDone.length > 0 && { whenDone: shownWhenDone(whenDone) }),
    };
  });

  const taskAgentStatus: ChatAgentStatus = {
    sessionActors,
    chatId: id,
  };

  return ok(taskAgentStatus);
}
