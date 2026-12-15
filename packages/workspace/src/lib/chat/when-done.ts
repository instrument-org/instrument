import { type AIGatewayModel } from "@instrument-org/ai-gateway";

import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { isTypedByUser } from "../typed-by-user";

/**
 * A message the person sent to go once the agent's turn ends (Send when
 * done). Its session holds it unwritten while the turn works, so no step of
 * that turn reads it, and the message is made only as it goes: its id sorts
 * after the turn it waited out, and its notes are worked out from what the
 * session was told by then.
 */
export interface WhenDoneSend {
  createdAt: Date;
  /** The draft it was sent from, claimed until it is written or let go. */
  fromDraft?: string;
  id: string;
  /** The model it was sent on, which the turn it goes in runs on. */
  model: AIGatewayModel.Type;
  prompt: string;
  /**
   * Writes the message with these words, as the message's own send does
   * once it goes, and answers with it. `sentWith` is the first of the
   * messages it goes with, when it is not that first.
   */
  write: (options: {
    prompt: string;
    sentWith?: StoreId.Message;
  }) => Promise<SessionMessage.UserWithParts>;
}

/** What a window shows of a message waiting for the turn to end. */
export type WhenDoneShown = Pick<WhenDoneSend, "createdAt" | "id" | "prompt">;

export function shownWhenDone(sends: readonly WhenDoneSend[]): WhenDoneShown[] {
  return sends.map(({ createdAt, id, prompt }) => ({ createdAt, id, prompt }));
}

/**
 * What goes to the agent together as its next turn once a turn ends: the
 * messages the person sent that it never read, from the front of the queue,
 * and every message waiting for the turn to end, as one turn rather than a
 * turn each. Undefined where the queue's first is held by a stop or is the
 * app's note rather than the person's words, which goes as it always has,
 * and where one message alone waits in the queue.
 */
export function sentTogether({
  heldMessageIds,
  queuedMessages,
  whenDone,
}: {
  heldMessageIds: readonly StoreId.Message[];
  queuedMessages: readonly SessionMessage.UserWithParts[];
  whenDone: readonly WhenDoneSend[];
}):
  | undefined
  | { queued: SessionMessage.UserWithParts[]; whenDone: WhenDoneSend[] } {
  const queued: SessionMessage.UserWithParts[] = [];
  for (const message of queuedMessages) {
    if (heldMessageIds.includes(message.id) || !isTypedByUser(message)) {
      break;
    }
    queued.push(message);
  }
  if (queued.length === 0 && queuedMessages.length > 0) {
    return undefined;
  }
  if (whenDone.length === 0 && queued.length < 2) {
    return undefined;
  }
  return { queued, whenDone: [...whenDone] };
}

/** A message marked as going with `first`, as one turn. */
export function sentWithFirst(
  message: SessionMessage.UserWithParts,
  first: StoreId.Message,
): SessionMessage.UserWithParts {
  return { ...message, metadata: { ...message.metadata, sentWith: first } };
}
