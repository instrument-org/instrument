import { omit } from "radashi";
import { z } from "zod";

import { type ChatId } from "../../schemas/chat-id";
import { DeviceIdSchema } from "../../schemas/device-id";
import { type Schedule, ScheduleSchema } from "../../schemas/schedule";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import { ChatWrites } from "../chat-writes";
import { sessionOfChat } from "../record-folders";
import { workspacePlaces } from "../workspace-places";
import { overrideKeyOf } from "./run-times";

/**
 * What the person does to a chat's schedule from its line or its row:
 * pause, resume, stop, skip one run time (an excluded override, as
 * JSCalendar keeps one), move it to a computer (this one unless `to` names
 * another, as Undo does), rewrite what each run does (blank for no
 * instructions), or put back the schedule a Stop took off.
 */
export const ScheduleChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pause") }),
  z.object({ kind: z.literal("resume") }),
  z.object({ kind: z.literal("stop") }),
  z.object({ at: z.number(), kind: z.literal("skip") }),
  z.object({ kind: z.literal("move"), to: DeviceIdSchema.optional() }),
  z.object({ instructions: z.string(), kind: z.literal("instruct") }),
  z.object({ kind: z.literal("restore"), schedule: ScheduleSchema }),
]);
export type ScheduleChange = z.output<typeof ScheduleChangeSchema>;

/** `schedule` paused or running, with no word of the person pausing it. */
export function withPause(schedule: Schedule, paused: boolean): Schedule {
  return { ...omit(schedule, ["pausedBy"]), paused };
}

/** The schedule `change` leaves, from the one the chat has, as the person makes it. */
export function changedSchedule(
  had: null | Schedule,
  change: ScheduleChange,
): null | Schedule {
  switch (change.kind) {
    case "restore": {
      // Undo puts back only what the Stop took off: a schedule set since stands.
      return had ?? change.schedule;
    }
    case "stop": {
      return null;
    }
    case "pause": {
      return had && { ...had, paused: true, pausedBy: "person" };
    }
    case "resume": {
      return had && withPause(had, false);
    }
    case "move": {
      return had && { ...had, runsOn: change.to ?? workspacePlaces().deviceId };
    }
    case "instruct": {
      const instructions = change.instructions.trim();
      return (
        had && {
          ...omit(had, ["instructions"]),
          ...(instructions !== "" && { instructions }),
        }
      );
    }
    case "skip": {
      if (!had) {
        return null;
      }
      const key = overrideKeyOf(change.at, had.rule.timeZone);
      return {
        ...had,
        rule: {
          ...had.rule,
          recurrenceOverrides: {
            ...had.rule.recurrenceOverrides,
            [key]: { excluded: true },
          },
        },
      };
    }
  }
}

/**
 * Changes the chat's schedule as the person asked, and says what it was
 * before, which the Undo of a Stop or a move puts back.
 */
export async function changeChatSchedule(
  chatId: ChatId,
  change: ScheduleChange,
): Promise<{ before: null | Schedule }> {
  const before = (await chatSchedule(chatId))?.schedule ?? null;
  const after = changedSchedule(before, change);
  if (after !== before) {
    const written = await setChatSchedule(chatId, after);
    if (written.isErr()) {
      throw written.error;
    }
  }
  return { before };
}

/**
 * Keeps the person's Stop in the chat: a changes part by the person on the
 * chat's newest message, which shows as "Schedule stopped" with Undo while
 * it is the last turn, and stays as history after. Nothing for a chat with
 * no message yet.
 */
export async function keepScheduleStop(
  chatId: ChatId,
  before: Schedule,
): Promise<void> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return;
  }
  const messages = await ChatReads.transcript({
    chatId,
    inherited: false,
    sessionId,
  });
  if (messages.isErr()) {
    throw messages.error;
  }
  // A first turn's session context stands after its first reply, and the chat
  // never shows it.
  const newest = messages.value.findLast(
    ({ role }) => role !== "session-context",
  );
  if (!newest) {
    return;
  }
  const saved = await ChatWrites.savePart(
    {
      data: {
        by: "person",
        changes: [{ after: null, before, chat: chatId, field: "schedule" }],
      },
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId: newest.id,
        sessionId,
      },
      type: "data-chatChanges",
    },
    chatId,
  );
  if (saved.isErr()) {
    throw saved.error;
  }
}
