import ms from "ms";

import { timeNotice } from "../model-text/request/time-notice";
import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { awakeMs, sleepsBetween } from "./awake-clock";
import { askRecords } from "./chat/asks";
import { isTypedByUser } from "./typed-by-user";

/**
 * How long a session works before it is first told the time. Each notice
 * after waits twice as long as the one before: half an hour, one hour, two,
 * four.
 */
const FIRST_AFTER_MS = ms("30 minutes");

/** What the wait is counted from. */
interface Since {
  at: Date;
  kind: Parameters<typeof timeNotice>[0]["since"];
}

/**
 * The time notice a session's next request is due, with the `status` that
 * says which one it is: how long the wait had to be, and since when. A
 * session told the notice of that status in its window is not due it again,
 * and the person writing starts the count over.
 *
 * The wait is since the person last wrote or answered a card, in the chat or
 * on the task's own page, or since a scheduled run started when that came
 * later. For a task that is the chat's wait rather than its own: a message
 * from its chat is not the person speaking. Time this computer slept is left
 * out, as nothing ran in it.
 */
export async function timeNoticeDue({
  chatId,
  messages,
  now,
  own,
}: {
  chatId: ChatId;
  /** The session's history, what a task carries on from its chat included. */
  messages: readonly SessionMessage.WithParts[];
  now: Date;
  /** The session's own messages. */
  own: readonly SessionMessage.WithParts[];
}): Promise<undefined | { status: string; text: string }> {
  // A session younger than the first notice is never due one, which spares
  // most tasks the read of their chat's records on every step.
  const started = own[0]?.metadata.createdAt;
  if (
    started === undefined ||
    awakeMs(started.getTime(), now.getTime()) < FIRST_AFTER_MS
  ) {
    return undefined;
  }
  const since = await waitingSince({ chatId, messages });
  if (since === undefined) {
    return undefined;
  }
  const waitedMs = awakeMs(since.at.getTime(), now.getTime());
  if (waitedMs < FIRST_AFTER_MS) {
    return undefined;
  }
  const step =
    FIRST_AFTER_MS * 2 ** Math.floor(Math.log2(waitedMs / FIRST_AFTER_MS));
  return {
    status: `${ms(step)} since ${since.at.toISOString()}`,
    text: timeNotice({
      now,
      since: since.kind,
      slept: sleepsBetween(since.at.getTime(), now.getTime()),
      waitedMs,
    }),
  };
}

async function waitingSince({
  chatId,
  messages,
}: {
  chatId: ChatId;
  messages: readonly SessionMessage.WithParts[];
}): Promise<Since | undefined> {
  const { answers, movedPast } = await askRecords(chatId);
  const heard = [
    movedPast?.typedAt,
    ...answers.flatMap(({ at, given }) =>
      given.kind === "stopped" ? [] : [at],
    ),
    messages.findLast(
      (message) => message.role === "user" && isTypedByUser(message),
    )?.metadata.createdAt,
  ];
  const run = messages.findLast((message) =>
    message.parts.some(
      (part) =>
        part.type === "data-scheduledRun" && part.data.nudge === undefined,
    ),
  );
  const all: Since[] = [
    ...heard.flatMap((at) => (at ? [{ at, kind: "person" as const }] : [])),
    ...(run
      ? [{ at: run.metadata.createdAt, kind: "scheduled-run" as const }]
      : []),
  ];
  return all.toSorted((a, b) => a.at.getTime() - b.at.getTime()).at(-1);
}
