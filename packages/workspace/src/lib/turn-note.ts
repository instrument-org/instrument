import {
  LENGTH_NOTE,
  repeatedStepsNote,
} from "../model-text/request/turn-notes";
import { givenEndOfTurnNote } from "./end-of-turn-checks";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { ChatReads } from "./chat-reads";
import {
  REPEATED_STEPS_MAX,
  REPEATED_STEPS_TOLD,
  repeatedSteps,
} from "./repeated-steps";

/**
 * Whether the next step carries on a reply the output limit cut off: the
 * turn's latest message is a step of the agent's that the model stopped
 * writing because it ran out of room.
 */
export function cutOffAtOutputLimit(
  messages: SessionMessage.WithParts[],
): boolean {
  const last = messages.at(-1);
  return (
    last?.role === "assistant" &&
    last.metadata.error === undefined &&
    !last.metadata.synthetic &&
    last.metadata.finishReason === "length"
  );
}

/**
 * The note a session's next step carries, read from its stored transcript:
 * `LENGTH_NOTE` on a step that carries on a reply the output limit cut off,
 * the end-of-turn checks' note on the step that corrects a reply failing one
 * (the note `endOfTurnNote` gave when it decided the turn goes on, never
 * judged again), `repeatedStepsNote` on a step after several the same,
 * otherwise none.
 */
export async function turnNoteFor({
  sessionId,
  chatId,
}: {
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<
  | undefined
  | {
      kind: "correction" | "output-limit" | "repeated-steps";
      text: string;
    }
> {
  const messages = await ChatReads.history({ chatId, sessionId });
  if (messages.isErr()) {
    return undefined;
  }
  if (cutOffAtOutputLimit(messages.value.messages)) {
    return { kind: "output-limit", text: LENGTH_NOTE };
  }
  const correction = givenEndOfTurnNote({
    messages: messages.value.messages,
    sessionId,
  });
  if (correction !== undefined) {
    return { kind: "correction", text: correction };
  }
  const repeated = repeatedSteps(messages.value.messages);
  if (repeated >= REPEATED_STEPS_TOLD) {
    return {
      kind: "repeated-steps",
      text: repeatedStepsNote(repeated, REPEATED_STEPS_MAX),
    };
  }
  return undefined;
}
