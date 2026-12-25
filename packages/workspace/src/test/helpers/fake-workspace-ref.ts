import { type WorkspaceActorRef } from "../../machines/workspace";

/**
 * A workspace machine for a test of a chat going away: no session of any chat
 * runs unless `running` says one is still active, and each event it is sent is
 * noted in `sent`.
 */
export function fakeWorkspaceRef({
  running,
  sent = [],
  trashing = [],
}: {
  running?: () => boolean;
  sent?: string[];
  trashing?: string[];
} = {}): WorkspaceActorRef {
  const sessions = running
    ? [{ getSnapshot: () => ({ status: running() ? "active" : "done" }) }]
    : [];
  return {
    getSnapshot: () => ({
      context: {
        chatsBeingTrashed: trashing,
        sessionRefsByChatId: { get: () => sessions },
      },
    }),
    send: (event: { type: string }) => {
      sent.push(event.type);
    },
  } as unknown as WorkspaceActorRef; // all a chat's stop asks of the actor
}
