import { type ChatId } from "../../schemas/chat-id";
import {
  askOfKind,
  type AskOutcome,
  type DeviceAskState,
} from "../../schemas/device-ask";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { resolveChat, sessionOfChat } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { ranForAsk } from "../records/recorded-turns";
import { startsAgain } from "../records/session-turns";
import { type Workspace } from "../workspace";
import { isWorking } from "./activity";
import { movedOnTo } from "./moved-turn";

/** Writes that this computer is done with a turn ask it took, and how it came out. */
export async function writeAskDone(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  done: { ask: string; how: string },
): Promise<void> {
  const written = await ChatWrites.deviceDone(chatId, chatSessionId, done);
  if (written.isErr()) {
    throw written.error;
  }
}

/**
 * Writes, for each turn ask this computer took in a chat and is done with,
 * that it is (`deviceDone`): once the turn that covered it is over or on a
 * card, or, with nothing at work here, once it was stopped before it began
 * or its message moved to another computer. It goes by how the chat stands
 * rather than by what just happened, so a word not written the first time is
 * written the next, and one already written is not written again.
 *
 * `wasRun` says which asks this process set going, once the chat came to
 * rest by itself, or found it will never start: one of those with no turn
 * that ended to show for it is over, however it got there. A quit leaves what waited for
 * the next launch to start, and is asked without it.
 */
export async function writeAsksDone(
  workspace: Workspace,
  id: ChatId,
  { wasRun = () => false }: { wasRun?: (ask: string) => boolean } = {},
): Promise<void> {
  const chatId = resolveChat(id);
  const chatSessionId = chatId ? sessionOfChat(chatId) : undefined;
  if (
    !chatId ||
    chatSessionId === undefined ||
    workspace.chatsBeingTrashed.includes(chatId)
  ) {
    return;
  }
  const ref = { chatId, sessionId: chatSessionId };
  const states = (await ChatReads.deviceAsks(ref)).unwrapOr([]);
  const takenAnywhere = states.flatMap((state) => {
    const turn = askOfKind(state.ask, "turn");
    return turn && state.status === "taken" ? [{ done: state.done, turn }] : [];
  });
  // Most chats: no computer was asked for a turn of it.
  if (takenAnywhere.length === 0) {
    return;
  }
  const here = chatRecords().device;
  const taken = takenAnywhere.filter(({ turn }) => turn.device === here);
  const turns = await ChatReads.turns(ref);
  if (turns.isErr()) {
    return;
  }
  const own = turns.value.filter(({ device }) => device === here);
  const isAtRest = !isWorking(workspace, chatId, chatSessionId);
  // What to say of one no turn of this computer's ended for, once nothing
  // is at work here.
  const outcomeUnended = (
    turn: (typeof taken)[number]["turn"],
  ): AskOutcome | undefined => {
    if (isStoppedUnstarted(turn.id, states)) {
      return "stopped";
    }
    if (movedOnTo(turn, states)) {
      return "moved";
    }
    return wasRun(turn.id) ? "dropped" : undefined;
  };
  for (const { done, turn } of taken) {
    const covering = own.findLast((each) => ranForAsk(each, turn.id));
    let how: string | undefined;
    if (
      covering &&
      covering.standing !== "atWork" &&
      // One begun again just now has not written so yet.
      (isAtRest || !startsAgain(covering))
    ) {
      how = covering.ended?.how;
    } else if (
      isAtRest &&
      (done === undefined || (covering && covering.at > done.at))
    ) {
      how = outcomeUnended(turn);
    }
    if (how !== undefined && how !== done?.how) {
      await writeAskDone(chatId, chatSessionId, { ask: turn.id, how });
    }
  }
}

/** Whether a stop of a turn ask was taken before anything of it began. */
function isStoppedUnstarted(
  ask: string,
  states: readonly DeviceAskState[],
): boolean {
  return states.some(
    (state) =>
      state.status === "taken" &&
      state.answer.reason === "unstarted" &&
      askOfKind(state.ask, "stop")?.stop.ask === ask,
  );
}
