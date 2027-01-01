import {
  type AIGatewayModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway";
import { isEqual } from "radashi";

import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { isSameModelAndConnection } from "../model-change";
import { isTypedByUser } from "../typed-by-user";

/**
 * A message the person sent to go once the agent's turn ends (Send when
 * done). Its session holds it unwritten while the turn works, so no step of
 * that turn reads it, and the message is made only as it goes: its id sorts
 * after the turn it waited out, and its notes are worked out from what the
 * session was told by then.
 */
export interface WhenDoneSend {
  /** What was chosen for `model` as it was sent, `null` for its defaults. */
  choice: ModelChoice | null;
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
export type WhenDoneShown = Pick<
  WhenDoneSend,
  "createdAt" | "fromDraft" | "id" | "prompt"
>;

export function shownWhenDone(sends: readonly WhenDoneSend[]): WhenDoneShown[] {
  return sends.map(({ createdAt, fromDraft, id, prompt }) => ({
    createdAt,
    ...(fromDraft === undefined ? {} : { fromDraft }),
    id,
    prompt,
  }));
}

/**
 * What goes to the agent together as its next turn once a turn ends: the
 * messages the person sent that it never read, from the front of the queue,
 * and the messages waiting for the turn to end, as one turn rather than a
 * turn each. A waiting message runs on the model and choice it was sent on,
 * whatever has been picked since, so one sent on others than the messages
 * before it waits for their turn to end too. Undefined where the queue's first is held by a stop or is the
 * app's note rather than the person's words, which goes as it always has,
 * and where one message alone waits in the queue.
 */
export function sentTogether({
  choice,
  heldMessageIds,
  model,
  queuedMessages,
  whenDone,
}: {
  /** What was chosen for `model` with the newest of the queue. */
  choice?: ModelChoice | null | undefined;
  heldMessageIds: readonly StoreId.Message[];
  /** The model the newest of the queue was sent on, which answers it all. */
  model: AIGatewayModel.Type;
  queuedMessages: readonly SessionMessage.UserWithParts[];
  whenDone: readonly WhenDoneSend[];
}):
  | undefined
  | {
      choice: ModelChoice | null | undefined;
      model: AIGatewayModel.Type;
      queued: SessionMessage.UserWithParts[];
      whenDone: WhenDoneSend[];
    } {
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
  const [first] = whenDone;
  const on =
    queued.length === 0 && first
      ? { choice: first.choice, model: first.model }
      : { choice, model };
  const other = whenDone.findIndex(
    (send) =>
      !isSameModelAndConnection(send.model, on.model) ||
      !isEqual(send.choice, on.choice ?? null),
  );
  const going = other === -1 ? [...whenDone] : whenDone.slice(0, other);
  if (going.length === 0 && queued.length < 2) {
    return undefined;
  }
  return { ...on, queued, whenDone: going };
}

/** A message marked as going with `first`, as one turn. */
export function sentWithFirst(
  message: SessionMessage.UserWithParts,
  first: StoreId.Message,
): SessionMessage.UserWithParts {
  return { ...message, metadata: { ...message.metadata, sentWith: first } };
}
