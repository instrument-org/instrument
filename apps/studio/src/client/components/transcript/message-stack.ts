import {
  type StoreId,
  type Turn,
  type TurnOpener,
} from "@instrument-org/workspace/client";

/** The space between two messages of one stack. */
export const STACK_GAP = 4;

/** Whether a message is the person's own bubble or chips with nothing drawn under it. */
function endsOnBubble({ fromChat, message, notes, picked }: TurnOpener) {
  return (
    !fromChat &&
    !picked &&
    notes.length === 0 &&
    (message.role !== "user" ||
      ((message.metadata.earlierVersions ?? []).length === 0 &&
        !message.instructionsChanges))
  );
}

/**
 * The turns whose message stands right under the one before as a stack: both
 * the person's, with no work, words, card or date between them. They are ones
 * sent while the agent worked, whether they still wait or it read them
 * together.
 */
export function stackedTurns(
  turns: readonly Turn[],
  separators: ReadonlyMap<StoreId.Message, unknown>,
): ReadonlySet<StoreId.Message> {
  return new Set(
    turns.flatMap((turn, index) => {
      const above = turns[index - 1];
      return above?.opener &&
        turn.opener &&
        !turn.opener.fromChat &&
        !turn.opener.picked &&
        above.inherited === turn.inherited &&
        !separators.has(turn.opener.message.id) &&
        [above.opener, ...(above.alsoSent ?? [])].every(endsOnBubble) &&
        above.rows.length === 0 &&
        above.live === undefined &&
        above.computerLine === undefined &&
        above.branchedFrom === undefined
        ? [turn.id]
        : [];
    }),
  );
}
