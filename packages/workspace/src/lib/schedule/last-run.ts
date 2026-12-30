import { type ChatId } from "../../schemas/chat-id";
import { ChatReads } from "../chat-reads";
import { sessionOfChat } from "../record-folders";
import { isTypedByUser } from "../typed-by-user";
import { type RunUnderWay, type ScheduledRunPart } from "./scheduler";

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

/**
 * Whether the chat is at work on a scheduled run with nothing typed in it
 * since the run began, so what it does is its own doing and not something
 * the person just asked for. No, where the records can't be read.
 */
export async function isRunAlone(chatId: ChatId): Promise<boolean> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return false;
  }
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    return false;
  }
  const isRun = ({ parts }: (typeof messages.value)[number]) =>
    parts.some(({ type }) => type === "data-scheduledRun");
  const latest = messages.value.findLast(
    (each) => each.role === "user" && (isRun(each) || isTypedByUser(each)),
  );
  return latest !== undefined && isRun(latest);
}

/**
 * How the app's closing left a scheduled run: `answered` where the person
 * has written in the chat since, `cutOff` partway through a reply or before
 * its first, or `ended` where its last reply is whole.
 */
export type RunAtClose = "answered" | "cutOff" | "ended";

/**
 * How a run under way as the app closed was left; none where the chat's
 * latest run is another. Rejects when the records can't be read.
 */
export async function scheduledRunAtClose({
  chatId,
  due,
}: RunUnderWay): Promise<RunAtClose | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return undefined;
  }
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    throw messages.error;
  }
  const start = messages.value.findLastIndex(({ parts }) =>
    parts.some(({ type }) => type === "data-scheduledRun"),
  );
  const run = messages.value[start]?.parts.find(
    (part) => part.type === "data-scheduledRun",
  );
  if (!run || run.data.due !== due) {
    return undefined;
  }
  const since = messages.value.slice(start + 1);
  if (since.some((each) => each.role === "user" && isTypedByUser(each))) {
    return "answered";
  }
  const reply = since.findLast(({ role }) => role === "assistant");
  if (reply?.role !== "assistant" || !reply.metadata.finishedAt) {
    return "cutOff";
  }
  const { error } = reply.metadata;
  return error?.kind === "aborted" && error.appClosed ? "cutOff" : "ended";
}
