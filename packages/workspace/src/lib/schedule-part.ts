import { type ChatId } from "../schemas/chat-id";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { chatSchedule } from "./chat-settings";
import { report } from "./reporter";
import { nextRunTimes } from "./schedule/run-times";
import { scheduleWords } from "./schedule/schedule-words";

/** How many coming runs the note names: the next, and the one after for the gap between them. */
const RUNS_NAMED = 2;

/** The locale the agent's schedules are worded in, as its times are. */
const LOCALE = "en-US";

/**
 * The chat's own schedule as it stands, or null for none; see the `state`
 * cadence for what the model hears of it. Nothing where it can't be read
 * just now, which is never mistaken for none.
 */
export async function createSchedulePart({
  chatId,
  createdAt,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  createdAt: Date;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  try {
    const schedule = (await chatSchedule(chatId))?.schedule;
    return {
      data: {
        schedule: schedule
          ? {
              name: schedule.name,
              next: nextRunTimes(schedule.rule, Date.now(), RUNS_NAMED),
              paused: schedule.paused,
              ...(schedule.pausedBy && { pausedBy: schedule.pausedBy }),
              times: scheduleWords(schedule.rule, LOCALE),
              timeZone: schedule.rule.timeZone,
            }
          : null,
      },
      metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
      type: "data-schedule",
    };
  } catch (error) {
    report(error);
    return undefined;
  }
}
