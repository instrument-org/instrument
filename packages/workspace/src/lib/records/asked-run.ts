import { type DeviceAskState } from "../../schemas/device-ask";
import { ranForAsk } from "./recorded-turns";
import { type SessionTurn } from "./session-turns";

/** How what a device did for a turn ask it took stands. */
export interface AskedRun {
  /** How it came out, once it is over: a `TurnOutcome`, or an `AskOutcome` no turn has. */
  how?: string;
  standing: SessionTurn["standing"];
  /** The turn that ran for the ask, or read or held its message; none while nothing says there was one. */
  turn?: SessionTurn;
}

/**
 * How what the named device did for a turn ask stands: the one answer to it,
 * from that device's word that it is done with the ask (`deviceDone`), and,
 * where it has given none (it is still at it, or an older build), from the
 * turn that covered the ask (`ranForAsk`). A turn it began for the ask after
 * it said so, as Try again does, stands over that word. An ask taken with
 * neither is at work: about to begin, or waiting behind another turn.
 */
export function askedRun(
  state: DeviceAskState,
  turns: readonly SessionTurn[],
): AskedRun {
  const { ask } = state;
  const done = state.status === "taken" ? state.done : undefined;
  const turn = turns.findLast(
    (each) => each.device === ask.device && ranForAsk(each, ask.id),
  );
  if (turn && (done === undefined || turn.at > done.at)) {
    return {
      ...(turn.ended && { how: turn.ended.how }),
      standing: turn.standing,
      turn,
    };
  }
  if (done) {
    return {
      how: done.how,
      // The card is up until it is answered or taken down, which the turn says.
      standing: turn?.standing === "onCard" ? "onCard" : "over",
      ...(turn && { turn }),
    };
  }
  return { standing: "atWork" };
}
