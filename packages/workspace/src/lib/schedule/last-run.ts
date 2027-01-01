import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type Stopper } from "../../schemas/stop-notice";
import { type StoreId } from "../../schemas/store-id";
import { openAsks } from "../chat/open-asks";
import {
  closedOnAt,
  isAppClosedNote,
  isFoundAtLaunchNote,
  isRestartedOn,
  isRestartNote,
  lastBeforeClosing,
} from "../chat/wake-event";
import { ChatReads } from "../chat-reads";
import { isToolPart } from "../is-tool-part";
import { sessionOfChat } from "../record-folders";
import { isTypedByUser } from "../typed-by-user";
import { lastRunRefusal } from "./run-verdict";
import { type RunUnderWay, type ScheduledRunPart } from "./scheduler";
import { type StoppedRun } from "./unfinished-run";

/**
 * The time the chat's records say its run times are run through, in epoch
 * ms: the latest one a scheduled run was for, or when the person last
 * started a run for none, which stands for every run time before it. Where
 * catch-up starts looking, so a slot a run already took is never run again.
 * None when no scheduled run is recorded; rejects when the records can't be
 * read. A run a later edit took back still counts, since its slot was taken.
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
        const { due, nudge, skipped = [] } = part.data;
        // A nudge comes later than the run it carries on began.
        const startedAt =
          due === undefined && nudge === undefined
            ? message.metadata.createdAt.getTime()
            : 0;
        const ran = Math.max(due ?? startedAt, ...skipped);
        latest = Math.max(latest ?? 0, ran);
      }
    }
  }
  return latest === 0 ? undefined : latest;
}

/** Whether a reply's end was written by a launch that found it cut off, so its time is that launch's. */
function endWrittenAtLaunch({ metadata }: SessionMessage.WithParts): boolean {
  const error = "error" in metadata ? metadata.error : undefined;
  return (
    error?.kind === "aborted" &&
    error.appClosed === true &&
    error.reason !== "quit"
  );
}

/** What the records say of a chat's latest scheduled run. */
export interface LastRun {
  /**
   * When the chat last ran, in epoch ms: the end of its latest run's turn, or
   * of the last one a task of that run brought on, or its start where it never finished, or a run time it was for or skipped
   * where that is later. The runs missed are looked for after it, a Run Now
   * included, which names no run time. Absent when no run is recorded.
   */
  over?: number;
  /**
   * How the run stopped short. Absent for one that finished, that the person
   * stopped or has written after, or that waits on an open ask of theirs.
   */
  stopped?: StoppedRun;
}

/**
 * What the records say of the chat's latest scheduled run; `isWorking` keeps
 * a turn still writing from reading as cut off. Rejects when the records
 * can't be read.
 */
export async function lastScheduledRun(
  chatId: ChatId,
  isWorking: () => Promise<boolean>,
): Promise<LastRun> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return {};
  }
  const over = await lastScheduledRunOver(chatId, sessionId);
  const messages = await ChatReads.transcript({ chatId, sessionId });
  if (messages.isErr()) {
    throw messages.error;
  }
  const stop = await ChatReads.stopped({ chatId, sessionId });
  if (stop.isErr()) {
    throw stop.error;
  }
  const stopped = stoppedRunIn(messages.value, stop.value);
  return {
    ...(over !== undefined && { over }),
    ...(stopped &&
      (await openAsks(chatId)).length === 0 &&
      !(await isWorking()) && { stopped }),
  };
}

/** `LastRun.over`. A run a later edit took back still counts, since it ran. */
async function lastScheduledRunOver(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<number | undefined> {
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
  for (const message of messages.value) {
    const { metadata, parts, role } = message;
    if (role === "assistant") {
      if (isRun && metadata.finishedAt && !endWrittenAtLaunch(message)) {
        latest = Math.max(latest ?? 0, metadata.finishedAt.getTime());
      }
      continue;
    }
    const run = parts.find((part) => part.type === "data-scheduledRun")?.data;
    isRun = run !== undefined || (isRun && isTaskReport(message));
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
 * Whether a note says how a run's task went, which the run was still under
 * way for. One about the app closing is not: run times passed while it was
 * closed, before any reply that follows.
 */
function isTaskReport(message: SessionMessage.WithParts): boolean {
  return (
    message.parts.some(({ type }) => type === "data-taskEvent") &&
    !isAppClosedNote(message) &&
    !isFoundAtLaunchNote(message)
  );
}

/**
 * How the latest scheduled run in these messages stopped short, from the last
 * reply it got; `stop` is the session's newest stop. The nudges a run got are
 * the same run.
 */
function stoppedRunIn(
  messages: SessionMessage.WithParts[],
  stop: { at: Date; by: Stopper } | undefined,
): StoppedRun | undefined {
  const runOf = ({ parts }: SessionMessage.WithParts) =>
    parts.find((part) => part.type === "data-scheduledRun")?.data;
  const start = messages.findLastIndex((message) => {
    const run = runOf(message);
    return run !== undefined && run.nudge === undefined;
  });
  const opener = messages[start];
  if (!opener) {
    return undefined;
  }
  const since = messages.slice(start + 1);
  if (since.some((each) => each.role === "user" && isTypedByUser(each))) {
    return undefined;
  }
  const last = since.findLast(({ role }) => role === "assistant");
  if (stop?.by === "person" && stop.at >= (last ?? opener).metadata.createdAt) {
    return undefined;
  }
  const said = since.filter(
    (message): message is SessionMessage.AssistantWithParts =>
      message.role === "assistant" && message.metadata.synthetic !== true,
  );
  const didSomething = said.some(({ parts }) =>
    parts.some(
      (part) => isToolPart(part) || (part.type === "text" && part.text !== ""),
    ),
  );
  const partway = didSomething ? { partway: true as const } : {};
  const wroteAt = Math.max(
    opener.metadata.createdAt.getTime(),
    ...said.flatMap(({ metadata, parts }) => [
      metadata.createdAt.getTime(),
      ...parts.map((part) => part.metadata.createdAt.getTime()),
    ]),
  );
  const endedAt =
    last?.role === "assistant" && !endWrittenAtLaunch(last)
      ? last.metadata.finishedAt?.getTime()
      : undefined;
  const how = howItStopped(
    since,
    stop && stop.at >= opener.metadata.createdAt ? stop : undefined,
  );
  if (how === undefined) {
    return undefined;
  }
  const at =
    how.reason === "refused" && !didSomething
      ? (runOf(opener)?.due ?? opener.metadata.createdAt.getTime())
      : (endedAt ?? wroteAt);
  return { at, ...partway, ...how };
}

/** Why a run got no further than these messages, from the last reply among them; none where it finished. */
function howItStopped(
  since: SessionMessage.WithParts[],
  stop: { by: Stopper } | undefined,
): Pick<StoppedRun, "provider" | "reason" | "refusal"> | undefined {
  const reply = since.findLast(({ role }) => role === "assistant");
  if (reply?.role !== "assistant") {
    return { reason: "cutOff" };
  }
  const { aiGatewayModel, error, finishReason, finishedAt } = reply.metadata;
  const refusal =
    error?.kind === "unknown" && error.noModel
      ? "model"
      : lastRunRefusal(since);
  if (refusal !== undefined) {
    return {
      ...(aiGatewayModel && {
        provider: {
          id: aiGatewayModel.params.providerConfigId,
          type: aiGatewayModel.params.provider,
        },
      }),
      reason: "refused",
      refusal,
    };
  }
  if (error && error.kind !== "aborted") {
    return { reason: "failed" };
  }
  if (error) {
    return error.appClosed
      ? { reason: error.restarted ? "failed" : "cutOff" }
      : error.reason === "timeout" || stop?.by === "app"
        ? { reason: "failed" }
        : undefined;
  }
  if (finishedAt === undefined) {
    return { reason: "cutOff" };
  }
  if (finishReason === "error") {
    return { reason: "failed" };
  }
  // The reply is whole, and the app closed on what it had asked for, or on
  // the tasks it left at work.
  const reached = lastBeforeClosing(since);
  const last = since.at(-1);
  if (reached && closedOnAt(reached) !== undefined) {
    return { reason: isRestartedOn(reached) ? "failed" : "cutOff" };
  }
  return last && isAppClosedNote(last)
    ? { reason: isRestartNote(last) ? "failed" : "cutOff" }
    : undefined;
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
