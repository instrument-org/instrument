import { type ScheduleRule, ScheduleRuleSchema } from "../../schemas/schedule";
import { hasEnd, nextRunTimes, shortestGapMs } from "./run-times";

/** The closest two runs of any schedule may come. */
const MIN_RUN_GAP_MS = 5 * 60_000;

/** Runs closer than this need the schedule to end. */
const OFTEN_RUN_GAP_MS = 60 * 60_000;

/** How many coming runs the gap between runs is read from. */
const GAP_SAMPLE = 500;

const RULE_KEYS = new Set([
  "byDay",
  "byHour",
  "byMinute",
  "byMonth",
  "byMonthDay",
  "bySetPosition",
  "count",
  "frequency",
  "interval",
  "until",
]);

const SCHEDULE_KEYS = new Set([
  "excludedRecurrenceRules",
  "recurrenceOverrides",
  "recurrenceRules",
  "start",
  "timeZone",
]);

/** JSCalendar's type marks, which say nothing a schedule reads. */
const IGNORED_KEYS = new Set(["@type"]);

/**
 * A rule as the agent wrote it, checked: JSON in the shape a schedule
 * takes, a zone that exists, a run still to come, no two runs closer than 5
 * minutes, and an end for one that runs more than once an hour. Answers the
 * rule, or why it is refused, in words the agent can act on.
 */
export function checkScheduleRule(
  text: string,
  nowMs: number,
): { error: string } | { rule: ScheduleRule } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "the rule is not JSON." };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { error: "the rule is a JSON object." };
  }
  const unknown = unknownKeys(value);
  if (unknown.length > 0) {
    return {
      error: `a schedule has no ${unknown.join(", ")}. It takes ${[...SCHEDULE_KEYS].join(", ")}, and each rule ${[...RULE_KEYS].join(", ")}.`,
    };
  }
  const parsed = ScheduleRuleSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      error: `${issue?.path.join(".") || "the rule"}: ${issue?.message ?? "not a schedule"}.`,
    };
  }
  const rule = parsed.data;
  if (!isTimeZone(rule.timeZone)) {
    return {
      error: `${rule.timeZone} is not a time zone; give an IANA name such as America/New_York.`,
    };
  }
  if (nextRunTimes(rule, nowMs, 1).length === 0) {
    return { error: "the schedule has no run after now." };
  }
  const gap = shortestGapOfAny(rule, nowMs);
  if (gap !== undefined && gap < MIN_RUN_GAP_MS) {
    return {
      error: "runs can be no closer than 5 minutes apart.",
    };
  }
  if (gap !== undefined && gap < OFTEN_RUN_GAP_MS && !hasEnd(rule)) {
    return {
      error:
        "a schedule that runs more than once an hour needs an end: give each rule a count or an until. When the user named none, ask them how long it should go on.",
    };
  }
  return { rule };
}

/** Whether a schedule runs more than once an hour, which its line shows the end of. */
export function runsOften(rule: ScheduleRule, nowMs: number): boolean {
  const gap = shortestGapMs(rule, nowMs, GAP_SAMPLE);
  return gap !== undefined && gap < OFTEN_RUN_GAP_MS;
}

/**
 * The shortest gap among the schedule's first {@link GAP_SAMPLE} runs, and
 * among each of its rules' own first runs: a rule that starts late (only in
 * February, say) is read from its own first run, past the whole schedule's
 * sample.
 */
function shortestGapOfAny(
  rule: ScheduleRule,
  nowMs: number,
): number | undefined {
  const gaps = [
    rule,
    ...(rule.recurrenceRules ?? []).map((each) => ({
      ...rule,
      recurrenceRules: [each],
    })),
  ].flatMap((each) => shortestGapMs(each, nowMs, GAP_SAMPLE) ?? []);
  return gaps.length > 0 ? Math.min(...gaps) : undefined;
}

/** The fields the rule has that a schedule doesn't take, each by its path. */
function unknownKeys(value: object): string[] {
  const unknown: string[] = [];
  const rules = (key: string, list: unknown) => {
    if (!Array.isArray(list)) {
      return;
    }
    const items: readonly unknown[] = list;
    for (const [index, each] of items.entries()) {
      if (typeof each === "object" && each !== null) {
        for (const field of Object.keys(each)) {
          if (!RULE_KEYS.has(field) && !IGNORED_KEYS.has(field)) {
            unknown.push(`${key}.${index.toString()}.${field}`);
          }
        }
      }
    }
  };
  for (const [key, field] of Object.entries(value)) {
    if (key === "recurrenceRules" || key === "excludedRecurrenceRules") {
      rules(key, field);
    } else if (!SCHEDULE_KEYS.has(key) && !IGNORED_KEYS.has(key)) {
      unknown.push(key);
    }
  }
  return unknown;
}

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
