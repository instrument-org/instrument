import {
  type AIGatewayModel,
  type AIGatewayModelURI,
  fetchModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import path from "node:path";
import { sort } from "radashi";
import { ulid } from "ulid";

import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import {
  askOfKind,
  type DeviceAsk,
  type DeviceAskState,
} from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { type Stopper } from "../../schemas/stop-notice";
import { type WorkspaceServices } from "../workspace-services";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import {
  chatConnectionId,
  chatModelURI,
  setChatComputer,
  chatModelChoice,
  setChatModel,
  setChatModelChoice,
} from "../chat-settings";
import { listComputers } from "../computers";
import { TypedError } from "../errors";
import { isUntitledChatSessionTitle } from "../generate-session-title";
import { getCurrentDate } from "../get-current-date";
import { createWriteQueue } from "../create-write-queue";
import { draftUnderWay, forgetDraft } from "../drafts/under-way";
import { computerNotesMessage } from "../new-message";
import { pathIsWithin } from "../path-is-within";
import { sessionOfChat } from "../record-folders";
import { runningDevicesFolder } from "../local-records/held-copies";
import { chatRecords } from "../records/chat-records";
import { askedRun } from "../records/asked-run";
import { ranForAsk } from "../records/recorded-turns";
import { type SessionTurn } from "../records/session-turns";
import { isPhone } from "../records/device-file";
import { updateSessionTitle } from "../update-session-title";
import { workspacePlaces } from "../workspace-places";
import { findModel } from "../model-access/find-model";
import { claudeAccountsRead } from "../model-access/model-list";
import { report } from "../reporter";
import { isWorking } from "./activity";
import { nameChat } from "./chat-name";
import { chatTurnElsewhere } from "./chats";
import {
  mayStillRun,
  type OpenTurn,
  openTurnsElsewhere,
} from "./open-elsewhere";
import { earlierRun, moveStep, runRecords } from "./moved-turn";
import { startsTurn } from "./starts-turn";
import { type TakenBack } from "./take-back";
import {
  deviceAskStates,
  givesUpAt,
  type ListedModelRef,
} from "./tasks-elsewhere";
import { type Workspace } from "../workspace";
import { type ModelAccess } from "../model-access/model-access";

/**
 * The chat's turn for a message, run on another of the person's computers:
 * the computer the person sent from writes the message into the chat's
 * records itself and a `deviceAsk` of kind `turn` naming the other
 * computer, which answers it (`deviceAnswer`), then adds the notes about
 * itself and runs the turn. The asking computer reads how it goes from the
 * answer and the reply as they arrive.
 */

/** A turn ask with its payload. */
type TurnAsk = NonNullable<ReturnType<typeof askOfKind<"turn">>>;

/**
 * Asks a computer to run the chat's turn for a message already in its
 * records: another one, or this one where the turn moves here.
 */
export async function askTurnElsewhere({
  after,
  chatId,
  choice,
  device,
  message,
  model,
}: {
  /** The stop asked of the computer the message moves from, which this one's start waits on. */
  after?: string | undefined;
  chatId: ChatId;
  choice?: ModelChoice | undefined;
  device: DeviceId;
  message: StoreId.Message;
  model?: ListedModelRef | undefined;
}): Promise<string> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    throw new Error(`Chat ${chatId} has no session`);
  }
  const id = ulid();
  const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
    at: await laterThanAskedOf(chatId, message),
    device,
    from: workspacePlaces().deviceId,
    id,
    kind: "turn",
    turn: {
      message,
      ...(after === undefined ? {} : { after }),
      ...(model ? { model } : {}),
      ...(choice ? { choice } : {}),
    },
  });
  if (written.isErr()) {
    throw written.error;
  }
  chatsWithTurnAsks.add(chatId);
  return id;
}

/**
 * Now, or just after the newest ask of a message when that was stamped by a
 * clock ahead of this one: which of a message's asks is newest is read from
 * when each was asked.
 */
async function laterThanAskedOf(
  chatId: ChatId,
  message: StoreId.Message,
): Promise<Date> {
  const newest = (await turnAskStates(chatId))
    .filter(({ ask }) => ask.turn.message === message)
    .at(-1)?.ask.at;
  const now = getCurrentDate();
  return newest && newest >= now ? new Date(newest.getTime() + 1) : now;
}

/** The turn asks of a chat, each with where it stands. */
async function turnAskStates(
  chatId: ChatId,
): Promise<{ ask: TurnAsk; state: DeviceAskState }[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  return (await deviceAskStates(chatId, chatSessionId)).flatMap((state) => {
    const ask = askOfKind(state.ask, "turn");
    return ask ? [{ ask, state }] : [];
  });
}

/** Whether any computer was asked to run the chat's turn for the message, however that ask stands. */
export async function isTurnAskedFor(
  chatId: ChatId,
  message: StoreId.Message,
): Promise<boolean> {
  return (await turnAskStates(chatId)).some(
    ({ ask }) => ask.turn.message === message,
  );
}

/**
 * Whether every reply since a message is another computer's, in a turn it
 * began before the message, and no computer was asked to run the message's
 * own turn: what was written then is no answer to it.
 */
export async function onlyEarlierTurnsElsewhereRepliedSince({
  chatId,
  message,
  messages,
  sessionId,
}: {
  chatId: ChatId;
  message: StoreId.Message;
  messages: readonly SessionMessage.WithParts[];
  sessionId: StoreId.Session;
}): Promise<boolean> {
  const turns = await ChatReads.turns({ chatId, sessionId });
  if (turns.isErr()) {
    return false;
  }
  const since = new Set(
    messages
      .slice(messages.findIndex(({ id }) => id === message))
      .map(({ id }) => id),
  );
  const replied = turns.value.filter(({ replies }) =>
    replies.some(({ id }) => since.has(id)),
  );
  const here = workspacePlaces().deviceId;
  return (
    replied.length > 0 &&
    replied.every((turn) => turn.device !== here && !since.has(turn.message)) &&
    !(await isTurnAskedFor(chatId, message))
  );
}

/** Takes a turn ask back, so the computer it named no longer runs it. */
export async function withdrawTurnAsk(
  chatId: ChatId,
  askId: string,
): Promise<DeviceAsk | undefined> {
  const chatSessionId = sessionOfChat(chatId);
  const found = (await turnAskStates(chatId)).find(
    ({ ask }) => ask.id === askId,
  );
  if (chatSessionId === undefined || !found || found.ask.withdrawn) {
    return found?.ask;
  }
  const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
    ...found.ask,
    withdrawn: true,
  });
  if (written.isErr()) {
    throw written.error;
  }
  return found.ask;
}

/** The chats this process asked another computer to run a turn in, which the clock checks. */
const chatsWithTurnAsks = new Set<ChatId>();

/** The chats whose turn asks the clock checks, each dropped once none waits on an answer. */
export function watchedTurnAsks(): ChatId[] {
  return [...chatsWithTurnAsks];
}

/**
 * Takes back the turn asks this computer made in a chat that have gone
 * unanswered until `givesUpAt`: the other computer no longer takes them, and
 * the message waits for the person to run it here or ask again.
 */
export async function giveUpTurnAsks(
  chatId: ChatId,
  now = getCurrentDate(),
): Promise<void> {
  const here = workspacePlaces().deviceId;
  let open = false;
  for (const { ask, state } of await turnAskStates(chatId)) {
    if (ask.from !== here || state.status !== "pending") {
      continue;
    }
    if (now.getTime() >= givesUpAt(ask)) {
      await withdrawTurnAsk(chatId, ask.id);
    } else {
      open = true;
    }
  }
  if (!open) {
    chatsWithTurnAsks.delete(chatId);
  }
}

/** Where the chat's turn on another computer stands, for the chat's end. */
export type TurnElsewhere = {
  /** The ask it runs for; none for a turn that computer began by itself. */
  askId?: string;
  /** When it was asked, or began, by the clock of the computer that did. */
  at: Date;
  device: DeviceId;
  /** When an ask with no answer is given up on, for `waiting`. */
  givesUpAt?: Date;
  message: StoreId.Message;
  model?: ListedModelRef;
  /** The computer it was moved from: asked to stop, or this one, which stopped before asking. */
  movedFrom?: DeviceId;
  /** Why it was refused, for `refused`. */
  reason?: string;
  status:
    | "refused"
    | "running"
    | "stopping"
    /** Moved to `device`, which waits for `movedFrom` to stop. */
    | "switching"
    /** Taken back by the give-up time with no answer. */
    | "unanswered"
    | "waiting";
  /** Set on a message still waiting for a computer that is on an earlier turn of the chat, which a Stop ends too. */
  onEarlierTurn?: true;
};

/**
 * The chat's turn on another computer, while it has something to say: the
 * newest one this computer asked for, or else one that computer began by
 * itself.
 */
export async function turnElsewhere(
  workspace: Workspace,
  chatId: ChatId,
): Promise<TurnElsewhere | undefined> {
  return (
    (await askedTurnElsewhere(chatId)) ??
    (await begunTurnElsewhere(workspace, chatId))
  );
}

/**
 * A turn of the chat a computer that is awake began by itself and has under
 * way. None while this computer runs one, and none on a build that can be
 * neither sent a message nor stopped.
 */
async function begunTurnElsewhere(
  workspace: Workspace,
  chatId: ChatId,
): Promise<TurnElsewhere | undefined> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return undefined;
  }
  const turn = (await begunTurns(chatId, chatSessionId)).find(
    ({ computer }) => computer.state.kind === "awake" && computer.takesTurns,
  );
  return turn && !isWorking(workspace, chatId, chatSessionId)
    ? {
        at: turn.at,
        device: turn.computer.device,
        message: turn.message,
        status: turn.stopAsked ? "stopping" : "running",
      }
    : undefined;
}

/** The turns of the chat other computers began by themselves and can be asked to stop. */
async function begunTurns(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
): Promise<OpenTurn[]> {
  return (await openTurnsElsewhere(chatId, chatSessionId)).filter(
    ({ ask, computer }) => ask === undefined && computer.stopsTurns,
  );
}

/**
 * The computer the chat's next message goes to because the chat's turn
 * waits for it or runs there; none while the next message can start a turn
 * anywhere.
 */
export async function computerOnTurn(
  workspace: Workspace,
  chatId: ChatId,
): Promise<DeviceId | undefined> {
  const asked = await askedTurnElsewhere(chatId);
  if (
    asked?.status === "waiting" ||
    asked?.status === "running" ||
    asked?.status === "stopping"
  ) {
    return asked.device;
  }
  return (await begunTurnElsewhere(workspace, chatId))?.device;
}

/**
 * Asks the computers partway through a turn of the chat they began by
 * themselves to stop it, each once, and answers with those asked. One
 * asleep reads the stop before it goes on (`wake-hold.ts`).
 */
export async function askBegunTurnsToStop(
  chatId: ChatId,
  {
    by,
    only = () => true,
    tasks = false,
  }: {
    by: Stopper;
    only?: (turn: OpenTurn) => boolean;
    /** Stops the tasks the chat started there too. */
    tasks?: boolean;
  },
): Promise<OpenTurn[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  const turns = (await begunTurns(chatId, chatSessionId)).filter(
    (turn) => !turn.stopAsked && only(turn),
  );
  for (const { computer, message } of turns) {
    await askStop(chatId, chatSessionId, computer.device, {
      by,
      message,
      ...(tasks ? { tasks } : {}),
    });
  }
  return turns;
}

/**
 * The newest turn this computer asked another one to run in a chat, while
 * it has something to say: waiting for an answer, running there (or being
 * stopped), refused, or given up on with no answer. Nothing once the reply
 * ended, once the message was taken back, or once it ran here.
 */
async function askedTurnElsewhere(
  chatId: ChatId,
): Promise<(TurnElsewhere & { askId: string }) | undefined> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return undefined;
  }
  const here = workspacePlaces().deviceId;
  const asks = await turnAskStates(chatId);
  const newestFromHere = asks.findLast(({ ask }) => ask.from === here);
  if (!newestFromHere) {
    return undefined;
  }
  // Another device may have moved the message on since.
  const { ask, state } =
    asks.findLast(
      (each) => each.ask.turn.message === newestFromHere.ask.turn.message,
    ) ?? newestFromHere;
  const history = await ChatReads.history({ chatId, sessionId: chatSessionId });
  if (history.isErr()) {
    return undefined;
  }
  const messages = history.value.messages;
  const at = messages.findIndex(({ id }) => id === ask.turn.message);
  // Taken back with Undo send: the message is gone.
  if (at === -1) {
    return undefined;
  }
  const turns = await ChatReads.turns({ chatId, sessionId: chatSessionId });
  if (turns.isErr()) {
    return undefined;
  }
  const fromMessage = new Set(messages.slice(at).map(({ id }) => id));
  const sinceMessage = turns.value.filter(
    (turn) => fromMessage.has(turn.message) || ranForAsk(turn, ask.id),
  );
  // What ran for the message before this ask of it, asked for or not, says
  // nothing about how this one stands.
  const isEarlierRun = (turn: SessionTurn) =>
    turn.ask === undefined
      ? turn.message === ask.turn.message
      : turn.ask !== ask.id &&
        asks.some(
          (each) =>
            each.ask.id === turn.ask &&
            each.ask.turn.message === ask.turn.message,
        );
  const since = sinceMessage.filter((turn) => !isEarlierRun(turn));
  const stopFirst =
    ask.turn.after === undefined
      ? undefined
      : (await deviceAskStates(chatId, chatSessionId)).find(
          (each) => each.ask.id === ask.turn.after,
        );
  const wasOn =
    stopFirst?.ask.device ?? sinceMessage.findLast(isEarlierRun)?.device;
  const fields = {
    askId: ask.id,
    at: ask.at,
    device: ask.device,
    message: ask.turn.message,
    ...(wasOn ? { movedFrom: wasOn } : {}),
    ...(ask.turn.model ? { model: ask.turn.model } : {}),
  };
  if (state.status === "taken") {
    // Moved here: this computer's own turn, shown as any other.
    if (ask.device === here) {
      return undefined;
    }
    const run = askedRun(state, turns.value);
    // Over, or the chat went on past it.
    if (
      run.standing !== "atWork" ||
      since
        .slice(run.turn ? since.indexOf(run.turn) + 1 : 0)
        .some(({ standing }) => standing !== "atWork")
    ) {
      return undefined;
    }
    if (run.turn && !(await mayStillRun(run.turn))) {
      return undefined;
    }
    const stopsAsked = (await deviceAskStates(chatId, chatSessionId)).filter(
      (each) => askOfKind(each.ask, "stop")?.stop.ask === ask.id,
    );
    // Stopped there before it began, which leaves nothing in its log, or
    // answered that nothing of it is left there to stop.
    if (
      stopsAsked.some(
        (each) =>
          (each.status === "taken" && each.answer.reason === "unstarted") ||
          (each.status === "refused" && each.reason === "ended"),
      )
    ) {
      return undefined;
    }
    const stopping = stopsAsked.some(({ status }) => status === "pending");
    return { ...fields, status: stopping ? "stopping" : "running" };
  }
  // Run here, or anything else answered it: the chat goes on as usual.
  if (
    since.some((turn) => ranForAsk(turn, ask.id) || turn.replies.length > 0)
  ) {
    return undefined;
  }
  if (state.status === "refused") {
    return {
      ...fields,
      ...(state.reason ? { reason: state.reason } : {}),
      status: "refused",
    };
  }
  if (state.status === "withdrawn" && (await stopsAskOf(chatId, ask.id))) {
    return undefined;
  }
  if (
    state.status === "withdrawn" ||
    getCurrentDate().getTime() >= givesUpAt(ask)
  ) {
    return { ...fields, status: "unanswered" };
  }
  const records = await runRecords(chatId, chatSessionId);
  const step = records && (await moveStep(ask, records, 0));
  if (step?.kind === "wait") {
    return { ...fields, status: "switching" };
  }
  const onEarlierTurn = (await openTurnsElsewhere(chatId, chatSessionId)).some(
    ({ computer }) =>
      computer.device === ask.device && computer.state.kind === "awake",
  );
  return {
    ...fields,
    givesUpAt: new Date(givesUpAt(ask)),
    ...(onEarlierTurn ? { onEarlierTurn } : {}),
    status: "waiting",
  };
}

/** Whether the chat's records have a stop of the turn an ask is for. */
async function stopsAskOf(chatId: ChatId, askId: string): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  return (
    chatSessionId !== undefined &&
    (await deviceAskStates(chatId, chatSessionId)).some(
      ({ ask }) => askOfKind(ask, "stop")?.stop.ask === askId,
    )
  );
}

/**
 * Asks every other computer running the chat's own turn to stop it, this
 * one running one too or not.
 */
export async function askTurnStopElsewhere(
  chatId: ChatId,
  by: Stopper,
): Promise<boolean> {
  const asked = await askAskedTurnToStop(chatId, by);
  const begun = await askBegunTurnsToStop(chatId, { by });
  return asked || begun.length > 0;
}

/**
 * Asks the computer this one asked to run the chat's turn to stop it. One
 * it has not taken yet is taken back too, where it was moved there or that
 * computer is on an earlier turn, whose Stop reaches what waits behind it.
 */
async function askAskedTurnToStop(
  chatId: ChatId,
  by: Stopper,
): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  const turn = await askedTurnElsewhere(chatId);
  if (chatSessionId === undefined || turn === undefined) {
    return false;
  }
  const isUntaken =
    (turn.movedFrom !== undefined || turn.onEarlierTurn === true) &&
    (turn.status === "switching" || turn.status === "waiting");
  if (turn.status !== "running" && !isUntaken) {
    return false;
  }
  if (isUntaken) {
    await withdrawTurnAsk(chatId, turn.askId);
  }
  await askStop(chatId, chatSessionId, turn.device, { ask: turn.askId, by });
  return true;
}

/** Asks a computer to stop the chat's turn, and answers with the ask's id. */
async function askStop(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  device: DeviceId,
  stop: {
    ask?: string;
    by: Stopper;
    message?: StoreId.Message;
    tasks?: boolean;
  },
): Promise<string> {
  const id = ulid();
  const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
    at: getCurrentDate(),
    device,
    from: workspacePlaces().deviceId,
    id,
    kind: "stop",
    stop: { ...stop, session: chatSessionId },
  });
  if (written.isErr()) {
    throw written.error;
  }
  return id;
}

/** The chat's turn under way or asked for, wherever it is, and the message it answers. */
async function turnToMove(
  workspace: Workspace,
  chatId: ChatId,
  chatSessionId: StoreId.Session,
): Promise<
  | {
      ask?: { ask: TurnAsk; state: DeviceAskState };
      device: DeviceId;
      message: StoreId.Message;
      /** What the message takes that only one computer has, by its path there. */
      onlyThere?: string;
    }
  | undefined
> {
  const here = workspacePlaces().deviceId;
  const history = await ChatReads.history({ chatId, sessionId: chatSessionId });
  const opener = history.isOk()
    ? history.value.messages.findLast(startsTurn)
    : undefined;
  if (opener?.role !== "user") {
    return undefined;
  }
  const asks = await turnAskStates(chatId);
  const runs = opener.metadata.turnAsk;
  const message =
    asks.find(({ ask }) => ask.id === runs)?.ask.turn.message ?? opener.id;
  const ask = asks.findLast((each) => each.ask.turn.message === message);
  const asked = history.isOk()
    ? history.value.messages.find(({ id }) => id === message)
    : undefined;
  const only = asked && takenFromOutside(asked);
  const found = { message, ...(only === undefined ? {} : { onlyThere: only }) };
  if (isWorking(workspace, chatId, chatSessionId)) {
    return { ...found, device: here, ...(ask ? { ask } : {}) };
  }
  if (ask) {
    return { ...found, ask, device: ask.ask.device };
  }
  const open = await chatTurnElsewhere(workspace, chatId);
  return open ? { ...found, device: open.device } : undefined;
}

/**
 * The first file or folder a message takes from outside the Instrument
 * folder, which no other computer has: one named by its absolute path, where
 * a file in the folder is named by its place there and a copy by its place
 * in the chat.
 */
function takenFromOutside(
  message: SessionMessage.WithParts,
): string | undefined {
  const { rootDir } = workspacePlaces();
  return message.parts
    .flatMap((part) =>
      part.type === "data-attachments"
        ? [
            ...part.data.files.map(({ filePath }) => filePath),
            ...(part.data.folders ?? []).map((folder) => folder.path),
          ]
        : part.type === "data-asks"
          ? part.data.asks.map(({ file }) => file.path)
          : [],
    )
    .find((at) => isAbsoluteAnywhere(at) && !pathIsWithin(at, rootDir));
}

/** Whether a path is absolute on any computer the records reach. */
function isAbsoluteAnywhere(at: string): boolean {
  return path.posix.isAbsolute(at) || path.win32.isAbsolute(at);
}

/**
 * Moves the chat's turn to another of the person's computers, or to this
 * one: the computer on it is asked to stop, with the tasks the chat started
 * there, and `device` to answer the message once it has (`moveStep`). The
 * chat's next messages go there too. False when the chat has no turn to
 * move, it is `device`'s already, or its message takes a file from outside
 * the Instrument folder.
 */
export async function moveTurn({
  chatId,
  device,
  model,
  stopHere,
  workspace,
}: {
  chatId: ChatId;
  device: DeviceId;
  /** The model to run it on, as `device` lists it; its default otherwise. */
  model?: ListedModelRef | undefined;
  /** Ends the chat's turn on this computer, with the tasks it started here. */
  stopHere: () => Promise<unknown>;
  workspace: Workspace;
}): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  const turn =
    chatSessionId === undefined
      ? undefined
      : await turnToMove(workspace, chatId, chatSessionId);
  if (
    chatSessionId === undefined ||
    turn === undefined ||
    turn.device === device ||
    turn.onlyThere !== undefined
  ) {
    return false;
  }
  const here = workspacePlaces().deviceId;
  let after: string | undefined;
  if (isWorking(workspace, chatId, chatSessionId)) {
    await stopHere();
  } else if (
    turn.ask === undefined ||
    turn.ask.state.status === "taken" ||
    turn.ask.state.status === "pending"
  ) {
    after = await askStop(chatId, chatSessionId, turn.device, {
      ...(turn.ask ? { ask: turn.ask.ask.id } : { message: turn.message }),
      by: "person",
      tasks: true,
    });
  }
  if (turn.ask?.state.status === "pending" && turn.ask.ask.from === here) {
    await withdrawTurnAsk(chatId, turn.ask.ask.id);
  }
  // One a computer is still on from before the message was sent.
  await askBegunTurnsToStop(chatId, {
    by: "person",
    only: ({ computer, message }) =>
      computer.device !== device && message !== turn.message,
    tasks: true,
  });
  const kept = await setChatComputer(chatId, device === here ? null : device);
  if (kept.isErr()) {
    throw kept.error;
  }
  const choice = turn.ask?.ask.turn.choice;
  await askTurnElsewhere({
    after,
    chatId,
    ...(choice ? { choice } : {}),
    device,
    message: turn.message,
    model,
  });
  return true;
}

/**
 * Run now: the turn moved to a computer that waits for the one before it to
 * stop, asked to start without waiting. False when none waits.
 */
export async function startMovedTurnNow(chatId: ChatId): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  const newest = await newestTurnAskFromHere(chatId);
  if (
    chatSessionId === undefined ||
    newest?.state.status !== "pending" ||
    newest.ask.turn.after === undefined
  ) {
    return false;
  }
  const { after: _after, ...turn } = newest.ask.turn;
  const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
    ...newest.ask,
    turn,
  });
  if (written.isErr()) {
    throw written.error;
  }
  return true;
}

/**
 * The model a turn of the chat asks for, through a connection of this
 * computer of the same kind that lists it, from the lists this computer has
 * cached (the ones its own `models.json` was written from); none where it has
 * no such connection or none lists the model. Of two accounts of a kind it is
 * the one the ask names (`listed.connection`), or with none named the chat's
 * own (`chatConnectionId`), and the first added only where that one doesn't
 * list the model.
 */
export async function modelForListed(
  models: ModelAccess,
  chatId: ChatId,
  listed: ListedModelRef,
): Promise<AIGatewayModel.Type | undefined> {
  if (listed.provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type) {
    // Its connections are main's to tell, once it has read Claude Code.
    await claudeAccountsRead(models);
  }
  const offers = models.getAIProviderConfigs().flatMap((each) => {
    const model =
      each.type === listed.provider
        ? models.modelCache
            .read(each.cacheIdentifier)
            ?.find(
              (cached) =>
                cached.canonicalId === listed.id && !cached.restricted,
            )
        : undefined;
    return model ? [{ connectionId: each.id, uri: model.uri }] : [];
  });
  const chatConnection =
    offers.length > 1 ? await chatConnectionId(models, chatId) : undefined;
  const preferred = [listed.connection, chatConnection];
  const inOrder = sort(offers, ({ connectionId }) => {
    const at = preferred.indexOf(connectionId);
    return at === -1 ? preferred.length : at;
  });
  for (const { uri } of inOrder) {
    const found = await fetchModel({
      captureException: report,
      configs: models.getAIProviderConfigs(),
      modelCache: models.modelCache,
      modelRoutes: models.modelRoutes,
      modelURI: uri,
    });
    if (found.ok) {
      return found.value;
    }
  }
  return undefined;
}

/**
 * Runs the chat's turn on this computer for a message already in its
 * records that names nothing of this computer: on another computer's ask,
 * or with Run here after one. Every id written here sorts after the
 * message; the chat's model setting here becomes `model`; the notes about
 * this computer go in a text-less message after it, which starts the turn;
 * and a chat with no title yet is named from the message.
 */
export async function runTurnForMessage({
  chatId,
  choice,
  message,
  model,
  notes: written,
  services,
  turnAsk,
}: {
  chatId: ChatId;
  /** What was chosen for the model with it, when anything was. */
  choice?: ModelChoice | undefined;
  message: SessionMessage.UserWithParts;
  model: AIGatewayModel.Type;
  /** The notes a run cut off before its turn started wrote, which start it now. */
  notes?: SessionMessage.UserWithParts | undefined;
  services: WorkspaceServices;
  /** The turn ask it runs for, which its notes name. */
  turnAsk?: string;
}): Promise<void> {
  const sessionId = message.metadata.sessionId;
  StoreId.noteMessageRead(message.id);
  const modelSet = await setChatModel(services.models, chatId, model.uri);
  if (modelSet.isErr()) {
    throw modelSet.error;
  }
  if (choice) {
    const chosen = await setChatModelChoice(chatId, choice);
    if (chosen.isErr()) {
      throw chosen.error;
    }
  }
  const notes =
    written ??
    (await computerNotesMessage({
      asked: message,
      chatId,
      services,
      ...(turnAsk
        ? { movedFrom: await movedFrom(chatId, sessionId, turnAsk), turnAsk }
        : {}),
    }));
  if (!written) {
    const saved = await ChatWrites.saveMessageWithParts(notes, chatId);
    if (saved.isErr()) {
      throw saved.error;
    }
  }
  services.workspace.addMessage({
    id: chatId,
    choice: (await chatModelChoice(chatId)) ?? null,
    message: notes,
    model,
    saved: true,
    sessionId,
  });
  const session = await ChatReads.session({ chatId, sessionId });
  if (session.isOk() && isUntitledChatSessionTitle(session.value.title)) {
    void (async () => {
      const title = await nameChat({
        chatId,
        message,
        model,
        models: services.models,
        workspace: services.workspace,
      });
      if (title.isOk()) {
        await updateSessionTitle({ chatId, sessionId, title: title.value });
      }
    })().catch((error: unknown) => {
      report(error);
    });
  }
}

/** The computer that was on a turn's message before its ask, for the notes its turn begins with. */
async function movedFrom(
  chatId: ChatId,
  sessionId: StoreId.Session,
  turnAsk: string,
): Promise<SessionMessageDataPart.MovedFromDataPart | undefined> {
  const records = await runRecords(chatId, sessionId);
  const run = records && earlierRun(turnAsk, records);
  if (!run || run.standing === "unstarted") {
    return undefined;
  }
  const computer = (await listComputers()).find(
    ({ device }) => device === run.device,
  );
  return {
    computer: computer?.name ?? "another of the user's computers",
    standing: run.standing === "atWork" ? "working" : run.standing,
  };
}

/** The newest turn ask this computer made in a chat, with where it stands. */
async function newestTurnAskFromHere(
  chatId: ChatId,
): Promise<{ ask: TurnAsk; state: DeviceAskState } | undefined> {
  const here = workspacePlaces().deviceId;
  return (await turnAskStates(chatId)).findLast(({ ask }) => ask.from === here);
}

/**
 * Undo send on a message waiting for another computer to answer: the ask
 * taken back, the message out of the records as a retraction every device
 * reads, and the draft it was sent from answered for the window to give
 * back. `sent` once that computer took it; nothing when no ask from here
 * waits on the message, or it came from no draft. Nothing too where that
 * draft is finished, as a relaunch finishes one whose message is in its chat:
 * the ask is taken back all the same, and the message, the only copy of the
 * words by then, stays in the chat, to run here or be asked again.
 */
export async function takeBackAskedTurn(
  chatId: ChatId,
  messageId: StoreId.Message,
): Promise<TakenBack | "sent" | undefined> {
  const chatSessionId = sessionOfChat(chatId);
  const newest = await newestTurnAskFromHere(chatId);
  if (chatSessionId === undefined || newest?.ask.turn.message !== messageId) {
    return undefined;
  }
  if (newest.state.status === "taken") {
    return "sent";
  }
  const history = await ChatReads.history({ chatId, sessionId: chatSessionId });
  const messages = history.isOk() ? history.value.messages : [];
  const message = messages.find(({ id }) => id === messageId);
  // A computer it was moved from has begun on it.
  if (message && (await begunAfter(chatId, messageId, messages))) {
    return "sent";
  }
  const draftId =
    message?.role === "user" ? message.metadata.fromDraft : undefined;
  if (draftId === undefined) {
    return undefined;
  }
  await withdrawTurnAsk(chatId, newest.ask.id);
  // A take that reached here meanwhile leaves the message where it is.
  if ((await newestTurnAskFromHere(chatId))?.state.status === "taken") {
    return "sent";
  }
  if (draftUnderWay(draftId) === undefined) {
    return undefined;
  }
  const retracted = await ChatWrites.retract(chatId, chatSessionId, [
    messageId,
  ]);
  if (retracted.isErr()) {
    return undefined;
  }
  forgetDraft(draftId);
  return { draftIds: [draftId] };
}

/** One Run here at a time per chat, so a second press finds the first one's turn begun. */
const runsHereInOrder = createWriteQueue();

/**
 * Run here: the newest turn this computer asked another one to run in a
 * chat, taken back and run on this computer instead, on the model it asked
 * for where this computer lists it, otherwise on the chat's model here.
 * False when there is none to run, it was taken there, or its turn has
 * begun.
 */
export async function runAskedTurnHere({
  chatId,
  services,
}: {
  chatId: ChatId;
  services: WorkspaceServices;
}): Promise<boolean> {
  return await runsHereInOrder(chatId, () =>
    runAskedTurnHereNow({ chatId, services }),
  );
}

async function runAskedTurnHereNow({
  chatId,
  services,
}: {
  chatId: ChatId;
  services: WorkspaceServices;
}): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  const newest = await newestTurnAskFromHere(chatId);
  if (
    chatSessionId === undefined ||
    newest === undefined ||
    newest.state.status === "taken"
  ) {
    return false;
  }
  await withdrawTurnAsk(chatId, newest.ask.id);
  const history = await ChatReads.history({ chatId, sessionId: chatSessionId });
  if (history.isErr()) {
    throw history.error;
  }
  const messages = history.value.messages;
  const message = messages.find(({ id }) => id === newest.ask.turn.message);
  if (
    message?.role !== "user" ||
    (await begunAfter(chatId, message.id, messages))
  ) {
    return false;
  }
  const { models } = services;
  // The connection it names is the other computer's.
  const asked = newest.ask.turn.model && {
    ...newest.ask.turn.model,
    connection: undefined,
  };
  const model =
    (asked && (await modelForListed(models, chatId, asked))) ??
    (await chatModelHere(models, chatId)) ??
    (await defaultModelHere(models));
  if (!model) {
    throw new TypedError.NotFound("No model on this computer runs this chat");
  }
  // The computer it waited for may be on a turn from before it.
  await askBegunTurnsToStop(chatId, { by: "person" });
  // An ask of this computer, taken as it is made: the computer the message
  // was asked of gives way to it however late it reads it.
  const turnAsk = await askTurnElsewhere({
    chatId,
    choice: newest.ask.turn.choice,
    device: newest.ask.from,
    message: message.id,
    model: asked,
  });
  const taken = await ChatWrites.deviceAnswer(chatId, chatSessionId, {
    ask: turnAsk,
    result: "taken",
  });
  if (taken.isErr()) {
    throw taken.error;
  }
  await runTurnForMessage({
    chatId,
    ...(newest.ask.turn.choice ? { choice: newest.ask.turn.choice } : {}),
    message,
    model,
    services,
    turnAsk,
  });
  return true;
}

/**
 * Whether a message's turn has begun: a message after it is the notes that
 * start one or a later one of the person's, or a computer has begun one from
 * it. What a turn from before it went on to write says nothing of it.
 */
async function begunAfter(
  chatId: ChatId,
  messageId: StoreId.Message,
  messages: readonly SessionMessage.WithParts[],
): Promise<boolean> {
  const since = messages.slice(
    messages.findIndex(({ id }) => id === messageId),
  );
  const sessionId = sessionOfChat(chatId);
  const turns = sessionId && (await ChatReads.turns({ chatId, sessionId }));
  return (
    since.slice(1).some(({ role }) => role === "user") ||
    (turns?.unwrapOr([]) ?? []).some(({ message }) =>
      since.some(({ id }) => id === message),
    )
  );
}

/** The chat's model setting, as this computer runs it. */
async function chatModelHere(
  models: ModelAccess,
  chatId: ChatId,
): Promise<AIGatewayModel.Type | undefined> {
  return await modelHere(models, await chatModelURI(models, chatId));
}

/**
 * This computer's default model, which a turn runs on when it was asked with
 * no model, or with one this computer lacks.
 */
export async function defaultModelHere(
  models: ModelAccess,
): Promise<AIGatewayModel.Type | undefined> {
  return await modelHere(models, await models.defaultModelURI?.());
}

async function modelHere(
  models: ModelAccess,
  uri: AIGatewayModelURI.Type | undefined,
): Promise<AIGatewayModel.Type | undefined> {
  if (uri === undefined) {
    return undefined;
  }
  const found = await findModel(models, uri);
  return found.ok ? found.value : undefined;
}

/**
 * Try again: the newest turn this computer asked another one to run in a
 * chat, refused or given up on, asked of the same computer once more, on
 * `model` where the person chose another. False when there is none to ask
 * again.
 */
export async function askTurnAgain({
  chatId,
  model,
}: {
  chatId: ChatId;
  model?: ListedModelRef;
}): Promise<boolean> {
  const newest = await newestTurnAskFromHere(chatId);
  if (newest === undefined || newest.state.status === "taken") {
    return false;
  }
  if (newest.state.status === "pending") {
    await withdrawTurnAsk(chatId, newest.ask.id);
  }
  const listed = model ?? newest.ask.turn.model;
  await askTurnElsewhere({
    chatId,
    ...(newest.ask.turn.choice ? { choice: newest.ask.turn.choice } : {}),
    device: newest.ask.device,
    message: newest.ask.turn.message,
    ...(listed ? { model: listed } : {}),
  });
  return true;
}

/** The turn asks whose end this process has heard, so each is heard once. */
const heardEnds = new Set<string>();

/**
 * Whether a turn this computer asked another to run in a chat has newly
 * ended, as the records that arrived say: taken there, and the chat's turn
 * after its message over. Each ask's end is said once per process.
 */
export async function askedTurnEnded(
  workspace: Workspace,
  chatId: ChatId,
): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  const newest = await newestTurnAskFromHere(chatId);
  if (
    chatSessionId === undefined ||
    newest?.state.status !== "taken" ||
    heardEnds.has(newest.ask.id)
  ) {
    return false;
  }
  if ((await turnElsewhere(workspace, chatId)) !== undefined) {
    return false;
  }
  heardEnds.add(newest.ask.id);
  return true;
}

/** The turns asked of this computer whose end `endsTurnAskedByPhone` or `cutOffTurnAskedByPhone` has told. */
const toldAskedOfHere = new Set<string>();

/**
 * Whether a chat that came to rest here was running a turn the person's
 * phone asked this computer for, so they wait for the reply there. Each ask is told once per
 * process, so a message sent here later in the same chat is not taken for it.
 */
export async function endsTurnAskedByPhone(chatId: ChatId): Promise<boolean> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return false;
  }
  const here = chatRecords().device;
  const newest = (await deviceAskStates(chatId, chatSessionId))
    .filter(
      ({ ask, status }) =>
        status === "taken" &&
        ask.kind === "turn" &&
        ask.device === here &&
        ask.from !== here,
    )
    .toSorted((a, b) => a.ask.at.getTime() - b.ask.at.getTime())
    .at(-1);
  if (newest === undefined || toldAskedOfHere.has(newest.ask.id)) {
    return false;
  }
  toldAskedOfHere.add(newest.ask.id);
  return await isPhone({
    device: newest.ask.from,
    devicesDir: runningDevicesFolder().devicesDir,
  });
}

/**
 * Whether the chat's newest turn here, found cut off, was one the person's
 * phone asked this computer for.
 */
export async function cutOffTurnAskedByPhone(chatId: ChatId): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    return false;
  }
  const here = chatRecords().device;
  const turn = (await ChatReads.turns({ chatId, sessionId }))
    .unwrapOr([])
    .findLast(({ device }) => device === here);
  const asked = (await deviceAskStates(chatId, sessionId)).find(
    ({ ask }) => ask.id === turn?.ask,
  );
  if (asked === undefined) {
    return false;
  }
  toldAskedOfHere.add(asked.ask.id);
  return await isPhone({
    device: asked.ask.from,
    devicesDir: runningDevicesFolder().devicesDir,
  });
}
