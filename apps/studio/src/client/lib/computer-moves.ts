import {
  type StoreId,
  type Turn,
  type WrittenOn,
} from "@instrument-org/workspace/client";

import { type ChatSeparator } from "./chat-separators";

/**
 * The computer that answered each message, by its turn, where another one
 * answered the turn before: the line over that message. None where the
 * message's separator says the chat moved to that computer already.
 */
export function computerMoves(
  turns: readonly Turn[],
  separators: ReadonlyMap<StoreId.Message, Pick<ChatSeparator, "computer">>,
): Map<StoreId.Message, WrittenOn> {
  const moves = new Map<StoreId.Message, WrittenOn>();
  let last: WrittenOn | undefined;
  for (const { answeredOn, id, opener } of turns) {
    if (!answeredOn) {
      continue;
    }
    const said =
      opener && separators.get(opener.message.id)?.computer?.to.device;
    if (
      opener &&
      last &&
      last.device !== answeredOn.device &&
      said !== answeredOn.device
    ) {
      moves.set(id, answeredOn);
    }
    last = answeredOn;
  }
  return moves;
}
