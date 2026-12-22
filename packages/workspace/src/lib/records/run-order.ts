import { askOfKind, type DeviceAsk } from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { type DeviceId } from "./device-id";

/**
 * A session's messages with each message's runs in the order they were
 * asked for. A message can be asked of a second computer while the first is
 * still on it, or asleep partway, and what the first writes from then on
 * has ids among or after the second's. Everything a computer wrote for a
 * message goes above the notes a computer asked later began with, so the
 * session's end, its history and its transcript are the newest run's.
 * `messages` come by id.
 */
export function inRunOrder(
  messages: SessionMessage.WithParts[],
  {
    deviceAsks,
    writtenBy,
  }: {
    deviceAsks: readonly DeviceAsk[] | undefined;
    writtenBy: ReadonlyMap<string, DeviceId>;
  },
): SessionMessage.WithParts[] {
  const asks = (deviceAsks ?? []).flatMap((each) => {
    const ask = askOfKind(each, "turn");
    return ask ? [ask] : [];
  });
  const answers = new Map(asks.map((ask) => [ask.id, ask.turn.message]));
  if (asks.length === 0) {
    return messages;
  }
  const runs = runsOf(messages, writtenBy);
  let ordered = messages;
  for (const notes of messages) {
    if (notes.role !== "user" || notes.metadata.turnAsk === undefined) {
      continue;
    }
    const own = notes.metadata.turnAsk;
    const message = answers.get(own);
    const at = asks.find(({ id }) => id === own)?.at;
    if (message === undefined || at === undefined) {
      continue;
    }
    const earlier = new Set<string>(
      asks
        .filter((ask) => ask.turn.message === message && ask.at < at)
        .map(({ id }) => id),
    );
    const late = new Set(
      messages
        .filter((each) => {
          const run = runs.get(each.id);
          return (
            each.id > notes.id &&
            run !== undefined &&
            (run.ask === undefined
              ? run.message === message &&
                writtenBy.get(each.id) !== writtenBy.get(notes.id)
              : earlier.has(run.ask))
          );
        })
        .map(({ id }) => id),
    );
    if (late.size === 0) {
      continue;
    }
    const rest = ordered.filter(({ id }) => !late.has(id));
    const before = rest.findIndex(({ id }) => id === notes.id);
    ordered = [
      ...rest.slice(0, before),
      ...ordered.filter(({ id }) => late.has(id)),
      ...rest.slice(before),
    ];
  }
  return ordered;
}

/**
 * The run each message a computer wrote belongs to: the turn ask its
 * newest notes there name, or, where it was asked nothing, the message it
 * began from. A message the person wrote belongs to none.
 */
export function runsOf(
  messages: readonly SessionMessage.WithParts[],
  writtenBy: ReadonlyMap<string, DeviceId>,
): Map<StoreId.Message, { ask?: string; message?: StoreId.Message }> {
  const openers = new Map<
    DeviceId | undefined,
    { ask?: string; message?: StoreId.Message }
  >();
  const runs = new Map<
    StoreId.Message,
    { ask?: string; message?: StoreId.Message }
  >();
  for (const { id, metadata, role } of messages) {
    const writer = writtenBy.get(id);
    if (role === "user") {
      const run =
        metadata.turnAsk === undefined
          ? { message: id }
          : { ask: metadata.turnAsk };
      openers.set(writer, run);
      if (metadata.turnAsk !== undefined) {
        runs.set(id, run);
      }
      continue;
    }
    const run = openers.get(writer);
    if (role === "assistant" && run) {
      runs.set(id, run);
    }
  }
  return runs;
}
