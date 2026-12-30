import { type ChatId } from "../../schemas/chat-id";
import { ChatReads } from "../chat-reads";
import { sessionOfChat } from "../record-folders";
import { type ScheduledRunPart } from "./scheduler";

/**
 * The latest run time the chat's records say a scheduled run was for, in
 * epoch ms: where catch-up starts looking, so a slot a run
 * already took is never run again. None when no scheduled run is recorded;
 * rejects when the records can't be read. A run a later edit took back
 * still counts, since its slot was taken.
 */
export async function lastScheduledRunDue(
  chatId: ChatId,
): Promise<number | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const messages = await ChatReads.transcript({
    chatId,
    earlierVersions: true,
    sessionId,
  });
  if (messages.isErr()) {
    throw messages.error;
  }
  let latest: number | undefined;
  for (const message of messages.value) {
    for (const part of message.parts) {
      if (part.type === "data-scheduledRun") {
        const ran = Math.max(part.data.due ?? 0, ...(part.data.skipped ?? []));
        latest = Math.max(latest ?? 0, ran);
      }
    }
  }
  return latest === 0 ? undefined : latest;
}

/**
 * When the chat last ran, in epoch ms: the end of its latest run's turn, or
 * its start where it never finished, or a run time it was for or skipped
 * where that is later. The runs missed while the app was closed are looked
 * for after it, a Run Now included, which names no run time. None when no
 * run is recorded; rejects when the records can't be read.
 */
export async function lastScheduledRunOver(
  chatId: ChatId,
): Promise<number | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const messages = await ChatReads.transcript({
    chatId,
    earlierVersions: true,
    sessionId,
  });
  if (messages.isErr()) {
    throw messages.error;
  }
  let latest: number | undefined;
  let isRun = false;
  for (const { metadata, parts, role } of messages.value) {
    if (role === "assistant") {
      if (isRun && metadata.finishedAt) {
        latest = Math.max(latest ?? 0, metadata.finishedAt.getTime());
      }
      continue;
    }
    const run = parts.find((part) => part.type === "data-scheduledRun")?.data;
    isRun = run !== undefined;
    if (run) {
      latest = Math.max(
        latest ?? 0,
        metadata.createdAt.getTime(),
        run.due ?? 0,
        ...(run.skipped ?? []),
      );
    }
  }
  return latest;
}

/**
 * What the chat's latest scheduled run started with (its `scheduledRun`
 * part's data), for a run a host process that ended cut off; none when no
 * run is recorded. Rejects when the records can't be read.
 */
export async function lastScheduledRunPart(
  chatId: ChatId,
): Promise<ScheduledRunPart | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    throw messages.error;
  }
  return messages.value
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "data-scheduledRun")?.data;
}
