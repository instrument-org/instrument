import { z } from "zod";

import { DeviceIdSchema } from "./device-id";

/**
 * A wall-clock date and time with no zone, as JSCalendar writes one
 * (`LocalDateTime`, RFC 8984): `2026-12-07T08:00:00`. The seconds may be
 * left off.
 */
const LocalDateTimeSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/,
    "a date and time as 2026-12-07T08:00:00, with no zone",
  )
  .refine(isDateTime, "a date and time that exists");

/** Whether the calendar has the date and the clock the time: no February 30. */
function isDateTime(text: string): boolean {
  const whole = text.length === "2026-12-07T08:00".length ? `${text}:00` : text;
  const date = new Date(`${whole}Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(whole);
}

/** Whether this computer knows the zone, without which no run time can be read. */
function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const WeekdaySchema = z.enum(["mo", "tu", "we", "th", "fr", "sa", "su"]);

export type Weekday = z.output<typeof WeekdaySchema>;

/**
 * One repeat rule, the part of JSCalendar's `RecurrenceRule` a schedule
 * takes: how often, every how many, which days, hours and minutes, which of
 * those in each period, and an end as a count or a last date.
 */
const RecurrenceRuleSchema = z.object({
  byDay: z
    .array(
      z.object({
        day: WeekdaySchema,
        /** Which of that weekday in the month or year: 1 the first, -1 the last. */
        nthOfPeriod: z
          .number()
          .int()
          .refine((n) => n !== 0 && Math.abs(n) <= 53)
          .optional(),
      }),
    )
    .min(1)
    .optional(),
  byHour: z.array(z.number().int().min(0).max(23)).min(1).optional(),
  byMinute: z.array(z.number().int().min(0).max(59)).min(1).optional(),
  /** Months as JSCalendar writes them, "1" for January to "12". */
  byMonth: z
    .array(
      z.enum(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"]),
    )
    .min(1)
    .optional(),
  byMonthDay: z
    .array(
      z
        .number()
        .int()
        .refine((n) => n !== 0 && Math.abs(n) <= 31),
    )
    .min(1)
    .optional(),
  bySetPosition: z
    .array(
      z
        .number()
        .int()
        .refine((n) => n !== 0),
    )
    .min(1)
    .optional(),
  count: z.number().int().positive().optional(),
  frequency: z.enum([
    "yearly",
    "monthly",
    "weekly",
    "daily",
    "hourly",
    "minutely",
  ]),
  interval: z.number().int().positive().optional(),
  until: LocalDateTimeSchema.optional(),
});

export type RecurrenceRule = z.output<typeof RecurrenceRuleSchema>;

/**
 * When a scheduled chat runs: the recurrence part of a JSCalendar object
 * (RFC 8984). `start` is the first run, in `timeZone`, so 8 AM stays 8 AM
 * across daylight saving; the rules repeat it, the excluded rules take
 * times out, and an override keyed by a date and time adds that time, or
 * drops it when it is `{ "excluded": true }`; its `title` names that date.
 */
export const ScheduleRuleSchema = z.object({
  excludedRecurrenceRules: z.array(RecurrenceRuleSchema).min(1).optional(),
  recurrenceOverrides: z
    .record(
      LocalDateTimeSchema,
      z.object({
        excluded: z.literal(true).optional(),
        /** That date's own name, which its run and the menu show: "Panthers vs. Tampa Bay". */
        title: z.string().min(1).optional(),
      }),
    )
    .optional(),
  recurrenceRules: z.array(RecurrenceRuleSchema).min(1).optional(),
  start: LocalDateTimeSchema,
  /** An IANA time zone name: `America/New_York`. */
  timeZone: z.string().refine(isTimeZone, {
    error: ({ input }) =>
      `${String(input)} is not a time zone; give an IANA name such as America/New_York`,
  }),
});

export type ScheduleRule = z.output<typeof ScheduleRuleSchema>;

/**
 * A chat's schedule, as its `schedule` setting holds it: the rule, the name
 * its agent gave it, whether it is paused, and the one computer that runs
 * it.
 */
export const ScheduleSchema = z.object({
  /** What each run is to do, as the agent that set the schedule wrote it; without it a run goes by what the chat says. */
  instructions: z.string().min(1).optional(),
  /** What the schedule is called wherever it shows: "Every weekday at 8:00 AM". */
  name: z.string().min(1),
  /** Run times that pass while paused are skipped, never caught up. */
  paused: z.boolean(),
  /**
   * Set while the person's own Pause stands, which the agent is told of.
   * Absent where an agent paused it, or a build that didn't say who did.
   */
  pausedBy: z.literal("person").optional(),
  rule: ScheduleRuleSchema,
  /** The computer that runs it; every other only shows it. */
  runsOn: DeviceIdSchema,
});

export type Schedule = z.output<typeof ScheduleSchema>;
