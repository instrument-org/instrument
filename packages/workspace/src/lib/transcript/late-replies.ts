import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { isToolPart } from "../is-tool-part";
import { type TranscriptMessage } from "./transcript-message";
import { opensTurn } from "./opens-turn";

type AnyMessage = SessionMessage.WithParts | TranscriptMessage;

/**
 * A computer's whole reply to a message another computer answered too, and
 * the first message of the run whose reply stands in the chat.
 */
export interface LateRun<T> {
  messages: T[];
  under: StoreId.Message;
}

/**
 * The replies that came to a message another computer had already been moved
 * to answer, each a run of its own out of the chat's way. The run asked for
 * last stands, except one started here with Run here, which the computer it
 * was first asked of can still answer after. A run that has not finished, or
 * was stopped, is no such reply, and nor is one the person had read when
 * they asked for another (`movedFrom` says it `finished`).
 *
 * `writerOf` says which computer wrote a message. A computer that had not
 * heard of a message as it began its last step writes its answer to the one
 * before after it, which is no reply to it: with no notes ahead, only the
 * computer a message was sent on answers it.
 */
export function lateRuns<T extends AnyMessage>(
  messages: readonly T[],
  writerOf: (message: T) => string | undefined,
): LateRun<T>[] {
  const found: LateRun<T>[] = [];
  let opener: T | undefined;
  let runs: T[][] = [];
  const settle = () => {
    found.push(...lateAmong(runs));
    runs = [];
  };
  for (const message of messages) {
    if (opensTurn(message)) {
      settle();
      opener = message;
      continue;
    }
    const current = runs.at(-1);
    if (
      message.role === "assistant" &&
      current?.[0]?.role !== "user" &&
      isByAnother(opener && writerOf(opener), writerOf(message))
    ) {
      continue;
    }
    if (current === undefined || beginsRun(message)) {
      runs.push([message]);
    } else {
      current.push(message);
    }
  }
  settle();
  return found;
}

/**
 * `messages` as the model reads them: a late reply of words alone is left
 * out, since the person reads the other one. One that made any call stays,
 * so what it did is not done again. `writers` has the device that wrote each
 * message.
 */
export function withoutLateWords(
  messages: SessionMessage.WithParts[],
  writers: ReadonlyMap<string, string> | undefined,
): SessionMessage.WithParts[] {
  const left = new Set(
    lateRuns(messages, ({ id }) => writers?.get(id))
      .filter(
        (run) =>
          !run.messages.some((message) => message.parts.some(isToolPart)),
      )
      .flatMap((run) => run.messages.map(({ id }) => id)),
  );
  return left.size === 0
    ? messages
    : messages.filter(({ id }) => !left.has(id));
}

function lateAmong<T extends AnyMessage>(runs: readonly T[][]): LateRun<T>[] {
  if (runs.length < 2) {
    return [];
  }
  const standing = standingOf(runs);
  const [first] = standing;
  if (
    !first ||
    movedFrom(first)?.standing === "finished" ||
    !standing.some(hasSomething)
  ) {
    return [];
  }
  return runs
    .filter((run) => run !== standing && isFinished(run))
    .map((run) => ({ messages: run, under: first.id }));
}

function standingOf<T extends AnyMessage>(runs: readonly T[][]): T[] {
  const [first = []] = runs;
  const last = runs.at(-1) ?? [];
  // The notes of a run started here name no ask, and the late one was asked
  // before it, so its own say nothing of a move.
  const isRunHere =
    first[0]?.role === "user" && first[0].metadata.turnAsk === undefined;
  return isRunHere && last[0] && movedFrom(last[0]) === undefined
    ? first
    : last;
}

/** Whether two messages are known to be from two computers. */
function isByAnother(
  first: string | undefined,
  second: string | undefined,
): boolean {
  return first !== undefined && second !== undefined && first !== second;
}

/** Whether a message is the notes a computer asked to answer begins with. */
function beginsRun(message: AnyMessage): boolean {
  return (
    message.role === "user" &&
    (message.metadata.turnAsk !== undefined || movedFrom(message) !== undefined)
  );
}

function movedFrom(message: AnyMessage) {
  return message.parts.find((part) => part.type === "data-movedFrom")?.data;
}

function hasSomething(message: AnyMessage): boolean {
  return message.role === "assistant" && message.parts.length > 0;
}

/** Whether a run ended in words the agent finished saying. */
function isFinished(run: readonly AnyMessage[]): boolean {
  const last = run.at(-1);
  return (
    last?.role === "assistant" &&
    last.metadata.finishReason === "stop" &&
    last.parts.some((part) => part.type === "text" && part.text.trim() !== "")
  );
}
