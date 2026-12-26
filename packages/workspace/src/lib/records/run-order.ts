import { group } from "radashi";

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
    writtenBy: Pick<ReadonlyMap<string, DeviceId>, "get">;
  },
): SessionMessage.WithParts[] {
  const asks = (deviceAsks ?? []).flatMap((each) => {
    const ask = askOfKind(each, "turn");
    return ask ? [ask] : [];
  });
  if (asks.length === 0) {
    return messages;
  }
  const runs = runsOf(messages, writtenBy);
  // Each run's messages, by the ask it was for, or by the message it began
  // from where it was asked nothing. Looking a run up here rather than going
  // through the session for each notes message keeps a long chat's cost to
  // its length, as this runs each time a record is folded into the session.
  const byAsk = group(messages, ({ id }) => runs.get(id)?.ask ?? "");
  const byMessage = group(messages, ({ id }) => runs.get(id)?.message ?? "");
  const askById = new Map(asks.map((ask) => [ask.id, ask]));
  const asksByMessage = group(asks, (ask) => ask.turn.message);
  let ordered = messages;
  for (const notes of messages) {
    if (notes.role !== "user" || notes.metadata.turnAsk === undefined) {
      continue;
    }
    const own = askById.get(notes.metadata.turnAsk);
    if (own === undefined) {
      continue;
    }
    const { message } = own.turn;
    const earlier = (asksByMessage[message] ?? [])
      .filter((ask) => ask.at < own.at)
      .flatMap((ask) => byAsk[ask.id] ?? []);
    const unasked = (byMessage[message] ?? []).filter(
      ({ id }) => writtenBy.get(id) !== writtenBy.get(notes.id),
    );
    const late = new Set(
      [...earlier, ...unasked]
        .filter(({ id }) => id > notes.id)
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
function runsOf(
  messages: readonly SessionMessage.WithParts[],
  writtenBy: Pick<ReadonlyMap<string, DeviceId>, "get">,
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
