import ms from "ms";
import { setTimeout as sleep } from "node:timers/promises";
import { unique } from "radashi";

import { type ChatId } from "../../schemas/chat-id";
import { askOfKind } from "../../schemas/device-ask";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { type Computer, listComputers } from "../computers";
import { sessionOfChat } from "../record-folders";
import { type SessionTurn, startsAgain } from "../records/session-turns";
import { isWorking } from "./activity";
import { thisDevice } from "./asks";
import { type Workspace } from "../workspace";

/**
 * A session's turn that another of the person's computers has under way, as
 * that computer's own records of it say.
 */
export interface OpenTurn {
  /** The turn ask it runs for; none for one the computer began by itself. */
  ask?: string;
  /** When it began, by that computer's clock. */
  at: Date;
  computer: Computer;
  /** The message that began it. */
  message: StoreId.Message;
  /** A stop naming the message has been asked of the computer. */
  stopAsked: boolean;
}

/**
 * How long a computer can be asleep partway through a turn before the turn
 * is taken as dropped: one replaced or broken never wakes to end it.
 */
const ASLEEP_HELD_MS = ms("1 day");

/**
 * The turns of a session other computers have under way: the newest each of
 * them began (`sessionTurns`), while its records leave it open. Only a
 * computer that is awake, or asleep and still due to go on, has one: a quit
 * ends its turns, and one that says nothing of how it stands can't be told
 * from one long gone. One whose build doesn't say when it launched has none
 * either: a turn it is on can't be told from one a crash cut off. The chat's
 * own turn at rest on a card it put up is over too: nothing runs there, and
 * the chat can go on anywhere.
 */
export async function openTurnsElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<OpenTurn[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  const here = thisDevice();
  const turns = await ChatReads.turns({ chatId, sessionId });
  const elsewhere = turns.unwrapOr([]).filter(({ device }) => device !== here);
  if (elsewhere.length === 0) {
    return [];
  }
  const asks = await ChatReads.deviceAsks({ chatId, sessionId: chatSessionId });
  if (asks.isErr()) {
    return [];
  }
  const isChats = sessionId === chatSessionId;
  const open = unique(elsewhere.toReversed(), ({ device }) => device).flatMap(
    (turn) => {
      if (
        (isChats ? turn.standing !== "atWork" : turn.standing === "over") ||
        // Its message has since been asked of a computer, whose turn it is.
        asks.value.some(
          ({ ask }) => askOfKind(ask, "turn")?.turn.message === turn.message,
        )
      ) {
        return [];
      }
      const stopsAsked = asks.value.filter(
        ({ ask }) =>
          ask.device === turn.device &&
          askOfKind(ask, "stop")?.stop.message === turn.message,
      );
      // It answered that nothing of the turn is left there.
      if (
        isChats &&
        stopsAsked.some(
          (state) => state.status === "refused" && state.reason === "ended",
        )
      ) {
        return [];
      }
      return [
        {
          stopAsked: stopsAsked.some(
            ({ status }) => status === "pending" || status === "taken",
          ),
          turn,
        },
      ];
    },
  );
  if (open.length === 0) {
    return [];
  }
  const now = new Date();
  const computers = await listComputers({ now });
  return open.flatMap(({ stopAsked, turn }) => {
    const computer = computers.find((each) => each.device === turn.device);
    return computer?.launchedAt && mayBeAt(computer, heardOf(turn), now)
      ? [
          {
            ...(turn.ask === undefined ? {} : { ask: turn.ask }),
            at: turn.at,
            computer,
            message: turn.message,
            stopAsked,
          },
        ]
      : [];
  });
}

/**
 * Whether a computer can still be at work its records leave open, last heard
 * of at `heardAt`: the one rule for it, whatever asks. Not once it has been
 * closed, or asleep for longer than it may wake to go on (`mayGoOn`), and not
 * once its app has launched since: one that went without quitting (a crash,
 * the power going) takes up none of what it finds, though nothing says so
 * until it opens the chat again. Work with no `heardAt` is what a launch
 * starts, or begins again.
 */
export function mayBeAt(
  computer: Computer,
  heardAt: Date | undefined,
  now: Date,
): boolean {
  return (
    mayGoOn(computer, now) &&
    (heardAt === undefined ||
      computer.launchedAt === undefined ||
      heardAt >= computer.launchedAt)
  );
}

/**
 * When a turn was last heard of, for `mayBeAt`: none for one its computer's
 * next launch starts again (`startsAgain`), nor for one at rest on a card,
 * which outlives a launch.
 */
export function heardOf(turn: SessionTurn): Date | undefined {
  return startsAgain(turn) || turn.standing === "onCard"
    ? undefined
    : (turn.replies.at(-1)?.metadata.createdAt ?? turn.at);
}

/**
 * Whether the computer a turn was asked of can still be at it (`mayBeAt`),
 * its records leaving it open. One a launch starts again is still to come,
 * however long that takes, and a computer that says nothing of how it stands
 * is taken at its records' word.
 */
export async function mayStillRun(
  turn: SessionTurn,
  now = new Date(),
): Promise<boolean> {
  if (startsAgain(turn)) {
    return true;
  }
  const computer = (await listComputers({ now })).find(
    ({ device }) => device === turn.device,
  );
  return computer === undefined || mayBeAt(computer, heardOf(turn), now);
}

/** Whether a computer is awake, or asleep no longer than it may wake to go on with its turns. */
function mayGoOn({ state }: Computer, now: Date): boolean {
  return (
    state.kind === "awake" ||
    (state.kind === "asleep" &&
      now.getTime() - state.since.getTime() < ASLEEP_HELD_MS)
  );
}

/** Whether another computer that is awake has a turn of the session under way. */
export async function hasAwakeTurnElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  return (await openTurnsElsewhere(chatId, sessionId)).some(
    ({ computer }) => computer.state.kind === "awake",
  );
}

/** How often a wake looks at whether the computer on the chat's turn is done with it. */
const LOOK_MS = ms("2 seconds");

/**
 * Resolves once no other computer that is awake has a turn of the session
 * under way, so a wake here doesn't start a second one beside it: at once
 * where this computer has one, which the wake joins.
 */
export async function turnsElsewhereOver(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<void> {
  while (
    (await hasAwakeTurnElsewhere(chatId, sessionId)) &&
    !isWorking(workspace, chatId, sessionId)
  ) {
    await sleep(LOOK_MS, undefined, { ref: false });
  }
}
