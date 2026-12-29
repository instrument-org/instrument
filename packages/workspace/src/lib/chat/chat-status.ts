import { z } from "zod";

/** Where a chat stands, as its row and its line say it. */
export const ChatStatusSchema = z.enum([
  "failed",
  "idle",
  "limited",
  "stopped",
  "waiting",
  "working",
]);

export type ChatStatus = z.output<typeof ChatStatusSchema>;

/**
 * Where a chat stands: the one rule every reader of a chat's status goes
 * through.
 *
 * - **working**: something of the chat's is moving. Its own turn, from the
 *   moment a message reaches its session until that turn ends; a task at
 *   work, here or on another computer this one asked; or a wake on its way
 *   to start a turn.
 * - **waiting**: a card or a question waits on the user, or a reply not yet
 *   read left them one in its words. It outranks work,
 *   being the part only the user can move along, unless they have written
 *   since it was asked: the turn their message starts is what the chat is on
 *   until it ends.
 * - **stopped**: the user's last action was a Stop of the chat's own turn,
 *   and no turn has started since.
 * - **failed**: the chat's last turn ended in an error, or the app closed on
 *   it or on the tasks it left at work, and nothing has been sent since.
 * - **limited**: the same, when what stopped it was a usage limit (a plan, a
 *   usage window) rather than something going wrong.
 * - **idle**: none of these.
 *
 * `moving` comes back beside `status`, which waiting outranks it in: whether
 * anything still moves is what marking the chat unread, naming it, and
 * telling the user it is done each read as it settles. `working` is the part
 * of it on this computer, which closing a window or quitting would stop.
 */
export function chatStatusOf({
  askedAt,
  failed,
  limited,
  ownTurn,
  spokeAt,
  stopped,
  tasksAtWork,
  tasksOut,
  wakeOnItsWay,
}: {
  /** When the newest of what waits on the user was asked, in ms; none when nothing does. */
  askedAt: number | undefined;
  /** The chat's last turn ended in an error, or the app closed on its work, with nothing sent after it. */
  failed: boolean;
  /** The chat's last turn stopped at a usage limit with nothing sent after it. */
  limited: boolean;
  /** The chat's own session has a turn: a message has reached it, and the turn it starts has not ended. */
  ownTurn: boolean;
  /** When the user last sent a message, in ms. */
  spokeAt: number;
  /** The user stopped the chat's own turn, and no turn has started since. */
  stopped: boolean;
  /** A task of the chat's is at work on this computer. */
  tasksAtWork: boolean;
  /** A task this computer asked another to run is still due from it (`isAnyStillDue`). */
  tasksOut: boolean;
  /** A wake is on its way to start a turn in one of the chat's sessions. */
  wakeOnItsWay: boolean;
}): {
  moving: boolean;
  ownWorking: boolean;
  status: ChatStatus;
  working: boolean;
} {
  const ownWorking = ownTurn;
  const working = chatWorks({ ownTurn, tasksAtWork, wakeOnItsWay });
  const moving = working || tasksOut;
  const hasAsk = askedAt !== undefined;
  const status =
    hasAsk && askedAt > spokeAt
      ? "waiting"
      : moving
        ? "working"
        : hasAsk
          ? "waiting"
          : stopped
            ? "stopped"
            : failed
              ? "failed"
              : limited
                ? "limited"
                : "idle";
  return { moving, ownWorking, status, working };
}

/**
 * Whether anything of the chat's still moves on this computer, the `working` that
 * `chatStatusOf` returns beside its status: its own turn, a task at work, or a
 * wake on its way.
 */
export function chatWorks({
  ownTurn,
  tasksAtWork,
  wakeOnItsWay,
}: {
  ownTurn: boolean;
  tasksAtWork: boolean;
  wakeOnItsWay: boolean;
}): boolean {
  return ownTurn || tasksAtWork || wakeOnItsWay;
}
