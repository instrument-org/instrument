import ms from "ms";
import { setTimeout as sleep } from "node:timers/promises";

import { type ChatId } from "../../schemas/chat-id";
import { askOfKind } from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { type Computer, listComputers } from "../computers";
import { sessionOfChat } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { isWorking } from "./activity";
import { joinedMidTurn } from "./mid-turn";
import { startsTurn } from "./starts-turn";
import { restsOnCard, turnEndedAt } from "./turn-ended-at";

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
 * The turns of a session other computers have under way, each read from
 * what that computer alone wrote, so another's messages in between say
 * nothing of it. Only a computer that is awake, or asleep and still due to
 * go on, has one: a quit ends its turns, and one that says nothing of how
 * it stands can't be told from one long gone. One whose build doesn't say
 * when it launched has none either: a turn it is on can't be told from one
 * a crash cut off. The chat's own turn at rest on a card it put up is over
 * too: nothing runs there, and the chat can go on anywhere.
 */
export async function openTurnsElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<OpenTurn[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  const writers = await ChatReads.writers({ chatId });
  const here = chatRecords().device;
  if (
    writers.isErr() ||
    ![...writers.value.values()].some((device) => device !== here)
  ) {
    return [];
  }
  const ref = { chatId, sessionId };
  const history = await ChatReads.history(ref);
  const stops = await ChatReads.stops(ref);
  const asks = await ChatReads.deviceAsks({ chatId, sessionId: chatSessionId });
  const cards = await ChatReads.asks({ chatId, sessionId: chatSessionId });
  if (history.isErr() || stops.isErr() || asks.isErr() || cards.isErr()) {
    return [];
  }
  const messages = history.value.own;
  const devices = new Set(messages.map(({ id }) => writers.value.get(id)));
  const open = [...devices].flatMap((device) => {
    if (device === undefined || device === here) {
      return [];
    }
    const wrote = messages.filter(
      (message) =>
        writers.value.get(message.id) === device &&
        // A note that neither starts a turn nor joins one can follow its end.
        (message.role !== "user" ||
          startsTurn(message) ||
          joinedMidTurn(message)),
    );
    const at = wrote.findLastIndex(startsTurn);
    const opener = wrote[at];
    if (
      opener?.role !== "user" ||
      turnEndedAt(
        wrote.slice(at),
        stops.value.findLast((stop) => stop.device === device),
      ) !== undefined ||
      (sessionId === chatSessionId && restsOnCard(wrote, cards.value.asks)) ||
      // Written there for a computer it was asked of, which may be another.
      asks.value.some(
        ({ ask }) => askOfKind(ask, "turn")?.turn.message === opener.id,
      )
    ) {
      return [];
    }
    const stopsAsked = asks.value.filter(
      ({ ask }) =>
        ask.device === device &&
        askOfKind(ask, "stop")?.stop.message === opener.id,
    );
    // It answered that nothing of the turn is left there.
    if (
      sessionId === chatSessionId &&
      stopsAsked.some(
        (state) => state.status === "refused" && state.reason === "ended",
      )
    ) {
      return [];
    }
    return [
      {
        ...(opener.metadata.turnAsk && { ask: opener.metadata.turnAsk }),
        at: opener.metadata.createdAt,
        device,
        message: opener.id,
        stopAsked: stopsAsked.some(
          ({ status }) => status === "pending" || status === "taken",
        ),
        wrote: wrote.slice(at),
      },
    ];
  });
  if (open.length === 0) {
    return [];
  }
  const now = new Date();
  const computers = await listComputers({ now });
  return open.flatMap(({ device, wrote, ...turn }) => {
    const computer = computers.find((each) => each.device === device);
    return computer?.launchedAt &&
      mayGoOn(computer, now) &&
      !isCutOffByLaunch(wrote, computer.launchedAt)
      ? [{ ...turn, computer }]
      : [];
  });
}

/**
 * Whether a turn with no end written was cut off as its computer's app went
 * without quitting (a crash, the power going), from what it wrote of the
 * turn, its opening message on: a launch takes up none it finds, so one
 * that wrote nothing since is over. The exception is a turn it was asked
 * for that has its notes and no reply yet, which a launch starts again.
 */
export function isCutOffByLaunch(
  wrote: readonly SessionMessage.WithParts[],
  launchedAt: Date,
): boolean {
  const last = wrote.at(-1);
  return (
    last !== undefined &&
    last.metadata.createdAt < launchedAt &&
    !(last.role === "user" && last.metadata.turnAsk !== undefined)
  );
}

/** Whether a computer is awake, or asleep no longer than it may wake to go on with its turns. */
function mayGoOn({ state }: Computer, now: Date): boolean {
  return (
    state.kind === "awake" ||
    (state.kind === "asleep" &&
      now.getTime() - state.since.getTime() < ASLEEP_HELD_MS)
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
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<void> {
  while (
    (await openTurnsElsewhere(chatId, sessionId)).some(
      ({ computer }) => computer.state.kind === "awake",
    ) &&
    !isWorking(chatId, sessionId)
  ) {
    await sleep(LOOK_MS, undefined, { ref: false });
  }
}
