import { z } from "zod";

import { chatsWithWakeOnItsWay } from "../../../lib/chat/wake-queue";
import { type Workspace } from "../../../lib/workspace";
import { type ChatId } from "../../../schemas/chat-id";
import { base } from "../../base";

/**
 * How many agents each chat at work has alive. A chat whose agent is about to
 * start on news of its own (`chatsWithWakeOnItsWay`) and that has none alive
 * counts one: stopped now, it would never hear it.
 */
function agentsAtWork(workspace: Workspace): Map<ChatId, number> {
  const atWork = new Map<ChatId, number>();
  for (const [chatId, sessionRefs] of workspace.sessionRefsByChatId) {
    const alive = sessionRefs.filter((sessionRef) =>
      sessionRef.getSnapshot().hasTag("agent.alive"),
    );
    if (alive.length > 0) {
      atWork.set(chatId, alive.length);
    }
  }
  for (const chatId of chatsWithWakeOnItsWay()) {
    if (!atWork.has(chatId)) {
      atWork.set(chatId, 1);
    }
  }
  return atWork;
}

const aliveAgentCount = base
  .input(z.void())
  .output(z.object({ count: z.number() }))
  .handler(({ context }) => {
    let count = 0;
    for (const agents of agentsAtWork(context.services.workspace).values()) {
      count += agents;
    }
    return { count };
  });

/** How many chats have an agent at work, in their own turn or a task's. */
const aliveChatCount = base
  .input(z.void())
  .output(z.object({ count: z.number() }))
  .handler(({ context }) => ({
    count: agentsAtWork(context.services.workspace).size,
  }));

export const agentStatus = {
  aliveAgentCount,
  aliveChatCount,
};
