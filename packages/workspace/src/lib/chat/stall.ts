import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { awakeMs } from "../awake-clock";
import { dropsBetween } from "../connection-drops";
import { connectionWaitSince } from "../connection-wait";
import { roomWaitEndedAt, waitsForRoom } from "../room-wait";
import { isToolPart } from "../is-tool-part";

/**
 * How long a task goes without progress before its chat is woken: no tool
 * call finished, and none running within its own wait. Every chat
 * intervention in real use came on a task past this; tasks still calling
 * tools were left alone every time.
 */
const STALL_AFTER_MS = ms("4 minutes");

/** How long a tool call may run, as its tool declares (`AgentTool.timeoutMs`). */
export type CallWaitMs = (
  part: SessionMessagePart.ToolPartInputAvailable,
  chatId: ChatId,
) => number;

/**
 * The last moment a task's running turn made progress, as epoch ms: its
 * latest finished tool call, or the turn's start when none has finished. A
 * call still running is progress until its tool's own wait runs out
 * (`callWaitMs`), since the tool-call machine ends a call there; one past it
 * is a call whose end never came. Without `callWaitMs` a running call is
 * progress however long it runs. Undefined when the transcript has no turn.
 */
export function lastProgressAt(
  messages: SessionMessage.WithParts[],
  now: number,
  callWaitMs?: (part: SessionMessagePart.ToolPartInputAvailable) => number,
): number | undefined {
  const turnStart = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const startedAt = messages[turnStart]?.metadata.createdAt;
  if (!startedAt) {
    return undefined;
  }
  const steps = messages
    .slice(turnStart + 1)
    .filter((message) => message.role === "assistant");
  let progress = startedAt.getTime();
  for (const part of steps.flatMap((step) => step.parts.filter(isToolPart))) {
    if (part.state === "output-available" || part.state === "output-error") {
      progress = Math.max(progress, part.metadata.endedAt.getTime());
    }
  }
  // Calls run only in the latest step; one left open in an earlier step
  // was cut off and runs no more. Calls queued behind a running one have no
  // `startedAt`, nor do calls written before the field existed, so with none
  // started the latest waiting call of a finished step is read as running.
  const current = steps.at(-1);
  const waiting = (current?.parts.filter(isToolPart) ?? []).filter(
    (part) => part.state === "input-available",
  );
  const started = waiting.filter((part) => part.metadata.startedAt);
  const running =
    started.length > 0
      ? started
      : current?.metadata.finishedAt
        ? waiting.slice(-1)
        : [];
  for (const part of running) {
    const since = (
      part.metadata.startedAt ?? part.metadata.createdAt
    ).getTime();
    const wait = callWaitMs?.(part) ?? Infinity;
    progress = Math.max(progress, Math.min(now, since + wait));
  }
  return progress;
}

/**
 * Decides, check by check, which working tasks have stalled enough to wake
 * their chat. The first wake for a stall comes once a task has gone
 * `STALL_AFTER_MS` without progress, the next after twice as long again,
 * then twice that, while the same stall goes on; progress starts it over. A
 * task waiting for the internet, or for room on a full disk, has not stalled,
 * and its time counts from when the wait is over.
 */
export function stallWatch() {
  const stalls = new Map<
    StoreId.Session,
    { progressAt: number; wakes: number; wokeAt: number }
  >();
  return {
    /**
     * Whether a task whose last progress was at `lastProgress` wakes its chat
     * now, and if so the moment the note counts from (the stall's start, or
     * the last wake for it), for the sleeps it names.
     */
    check(
      sessionId: StoreId.Session,
      lastProgress: number,
      now: number,
    ): { since: number } | undefined {
      if (
        connectionWaitSince(sessionId) !== undefined ||
        waitsForRoom(sessionId)
      ) {
        return undefined;
      }
      const progressAt = Math.max(
        lastProgress,
        dropsBetween(lastProgress, now).at(-1)?.end ?? 0,
        roomWaitEndedAt(sessionId) ?? 0,
      );
      const stall = stalls.get(sessionId);
      const same = stall?.progressAt === progressAt ? stall : undefined;
      if (!same) {
        stalls.delete(sessionId);
        if (awakeMs(progressAt, now) < STALL_AFTER_MS) {
          return undefined;
        }
        stalls.set(sessionId, { progressAt, wakes: 1, wokeAt: now });
        return { since: progressAt };
      }
      if (awakeMs(same.wokeAt, now) < STALL_AFTER_MS * 2 ** same.wakes) {
        return undefined;
      }
      stalls.set(sessionId, { progressAt, wakes: same.wakes + 1, wokeAt: now });
      return { since: same.wokeAt };
    },
    /** Forgets every task not in `working`, so one that returns starts over. */
    keepOnly(working: Set<StoreId.Session>) {
      for (const id of stalls.keys()) {
        if (!working.has(id)) {
          stalls.delete(id);
        }
      }
    },
  };
}
