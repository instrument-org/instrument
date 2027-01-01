import {
  type StoreId,
  type Turn,
  type WrittenOn,
} from "@instrument-org/workspace/client";

/** A chat's move to another computer. */
export interface ChatMove {
  /** Whether the chat was on this computer before, and is again. */
  back: boolean;
  from: WrittenOn;
  to: WrittenOn;
}

/**
 * Where the chat moved to another computer, by the message it moved with: the
 * first one another computer answered than the turn before. The device a
 * message was typed on moves nothing, since a phone or another computer can
 * send a message for this one to answer. One sent here and not answered yet
 * counts as this computer's while `isForHere`, so its line is there from the
 * press; any other waits for its reply.
 */
export function computerMoves(
  turns: readonly Turn[],
  isForHere = false,
): Map<StoreId.Message, ChatMove> {
  const moves = new Map<StoreId.Message, ChatMove>();
  let last: WrittenOn | undefined;
  let wasHere = false;
  const lastAnswered = turns.findLastIndex((turn) => turn.answeredOn);
  for (const [index, { answeredOn, opener }] of turns.entries()) {
    const sentOn =
      isForHere && index > lastAnswered && opener?.message.role === "user"
        ? opener.message.writtenOn
        : undefined;
    const on = answeredOn ?? (sentOn?.here ? sentOn : undefined);
    if (!on) {
      continue;
    }
    if (
      opener &&
      last &&
      last.device !== on.device &&
      !(last.here && on.here)
    ) {
      moves.set(opener.message.id, {
        back: on.here && wasHere,
        from: last,
        to: on,
      });
    }
    last = on;
    wasHere ||= on.here;
  }
  return moves;
}
