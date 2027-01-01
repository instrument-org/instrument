import { AGENT_DECIDE_LANGUAGE } from "../constants";
import { type FoldedTick } from "../schemas/checklist-tick";
import { type FoldedCardEdit } from "../schemas/message-card-edit";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { checklistTicksSinceTold } from "./checklist-ticks";
import { messageCardStates } from "./message-card-states";
import { type SessionHistory } from "./records/fold";

/** What the person changed in the chat's replies that the agent has yet to be told. */
export interface UntoldEdits {
  /** Message cards edited in place or put back, each as it now reads. */
  cards: SessionMessageDataPart.EditedMessage[];
  /**
   * Checklist items ticked or unticked, each as it now stands. Those in a reply
   * with a list to answer are left out, since its own button sends them; a
   * message typed instead still tells the agent of them.
   */
  ticks: SessionMessageDataPart.ChecklistTicksDataPart["items"];
}

const LIST_TO_ANSWER = new RegExp(
  `^[ \\t]*\`{3,}${AGENT_DECIDE_LANGUAGE}\\b`,
  "m",
);

/**
 * The edits a next message is the first to tell the agent of, read from the
 * whole of the session's history.
 */
export function untoldEdits({
  cardEdits,
  history,
  ticks,
}: {
  cardEdits: readonly FoldedCardEdit[];
  history: Pick<SessionHistory, "messages" | "stops">;
  ticks: readonly FoldedTick[];
}): UntoldEdits {
  const { messages } = history;
  const withListToAnswer = new Set<string>(
    messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" && LIST_TO_ANSWER.test(part.text)
          ? [part.metadata.id]
          : [],
      ),
    ),
  );
  return {
    cards: messageCardStates(history).untold(cardEdits),
    ticks: (checklistTicksSinceTold({ messages, ticks })?.items ?? []).filter(
      ({ part }) => !withListToAnswer.has(part),
    ),
  };
}
