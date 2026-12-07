import { z } from "zod";

import { type ChatId } from "../../schemas/chat-id";
import { type Schedule, ScheduleSchema } from "../../schemas/schedule";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import { overrideKeyOf } from "./run-times";

/**
 * What the person does to a chat's schedule from its line or its row:
 * pause, resume, stop, skip one run time (an excluded override, as
 * JSCalendar keeps one), or put back the schedule a Stop took off.
 */
export const ScheduleChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pause") }),
  z.object({ kind: z.literal("resume") }),
  z.object({ kind: z.literal("stop") }),
  z.object({ at: z.number(), kind: z.literal("skip") }),
  z.object({ kind: z.literal("restore"), schedule: ScheduleSchema }),
]);
export type ScheduleChange = z.output<typeof ScheduleChangeSchema>;

/** The schedule `change` leaves, from the one the chat has. */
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
    case "pause":
    case "resume": {
      return had && { ...had, paused: change.kind === "pause" };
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
 * before, which a Stop's Undo puts back.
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
