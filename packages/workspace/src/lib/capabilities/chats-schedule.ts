import { z } from "zod";

import { CHATS_ARE_THE_CHATS } from "../../model-text/commands/chats-command";
import { SCHEDULE_HELP } from "../../model-text/commands/schedule-command";
import { type Schedule } from "../../schemas/schedule";
import { recordChatChange } from "../chat-changes";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import { checkScheduleRule } from "../schedule/check-schedule";
import { nextRunTimes } from "../schedule/run-times";
import { getWorkspaceConfig } from "../workspace-config";
import { defineCapability } from "./define";

/** How many coming runs the command lists. */
const RUNS_LISTED = 5;

/** A run time as the command prints it, in the schedule's zone. */
function runTime(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZone,
    timeZoneName: "short",
    weekday: "short",
    year: "numeric",
  }).format(new Date(ms));
}

/** The schedule as the command shows it: its name, its state, its next runs and its rule. */
function scheduleText(schedule: Schedule, nowMs: number): string {
  const { deviceId } = getWorkspaceConfig();
  const runs = nextRunTimes(schedule.rule, nowMs, RUNS_LISTED);
  const where =
    schedule.runsOn === deviceId
      ? ""
      : "\nIt runs on another of the user's computers, not this one.";
  const state = schedule.paused
    ? "\nPaused: run times pass without running until it is resumed."
    : "";
  const next =
    runs.length === 0
      ? "\nNo run is left."
      : `\nNext runs:\n${runs.map((ms) => `  ${runTime(ms, schedule.rule.timeZone)}`).join("\n")}`;
  return `${schedule.name}${state}${where}${next}\nRule: ${JSON.stringify(schedule.rule)}`;
}

/** Words that, given alone, ask to see the schedule. */
const SHOW_WORDS = new Set(["list", "show", "status"]);

/**
 * The input with a subcommand typed where the name goes (`schedule list`,
 * `schedule stop`) read as what it asks for, since a name given alone renames
 * the schedule.
 */
function withSubcommandRead<
  T extends {
    name?: string | undefined;
    pause: boolean;
    resume: boolean;
    rule?: string | undefined;
    stop: boolean;
  },
>(input: T): T {
  const { name, pause, resume, rule, stop } = input;
  if (name === undefined || rule !== undefined || pause || resume || stop) {
    return input;
  }
  if (SHOW_WORDS.has(name)) {
    return { ...input, name: undefined };
  }
  return name === "pause" || name === "resume" || name === "stop"
    ? { ...input, name: undefined, [name]: true }
    : input;
}

export const chatsSchedule = defineCapability({
  input: z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("what the schedule is called where it shows"),
    pause: z.boolean().default(false).describe("stop runs until resumed"),
    resume: z.boolean().default(false).describe("let a paused schedule run"),
    rule: z
      .string()
      .optional()
      .describe(
        "the JSCalendar recurrence, as JSON, from stdin or the last word",
      ),
    stop: z
      .boolean()
      .default(false)
      .describe("take the schedule off this chat"),
  }),
  name: "chats.schedule",
  output: z.string(),
  async run(input, ctx) {
    const { name, pause, resume, rule, stop } = withSubcommandRead(input);
    const now = Date.now();
    const had = (await chatSchedule(ctx.chatId))?.schedule ?? null;
    const asked = [pause, resume, stop, rule !== undefined].filter(Boolean);
    if (asked.length > 1) {
      throw new Error(
        "schedule: give a rule, --pause, --resume or --stop, one at a time.",
      );
    }
    const set = async (after: null | Schedule, said: string) => {
      const written = await setChatSchedule(ctx.chatId, after);
      if (written.isErr()) {
        throw new Error(`schedule: ${written.error.message}`);
      }
      recordChatChange({
        after,
        before: had,
        chat: ctx.chatId,
        field: "schedule",
      });
      return said;
    };
    if (asked.length === 0 && name === undefined) {
      return had === null
        ? "This chat has no schedule."
        : scheduleText(had, now);
    }
    if (stop || pause || resume) {
      if (had === null) {
        throw new Error("schedule: this chat has no schedule.");
      }
      if (stop) {
        return set(null, `Stopped scheduling this chat: ${had.name}`);
      }
      if (had.paused === pause) {
        return `This chat's schedule is already ${pause ? "paused" : "running"}.`;
      }
      const after = { ...had, paused: pause };
      return set(
        after,
        `${pause ? "Paused" : "Resumed"} this chat's schedule.\n${scheduleText(after, now)}`,
      );
    }
    if (rule === undefined) {
      if (had === null || name === undefined) {
        throw new Error(
          "schedule: a new schedule needs a name and a rule. --help says how.",
        );
      }
      const after = { ...had, name };
      return set(
        after,
        `Renamed this chat's schedule.\n${scheduleText(after, now)}`,
      );
    }
    const scheduleName = name ?? had?.name;
    if (scheduleName === undefined) {
      throw new Error(
        'schedule: name it as it should show, in a few words: "Every weekday at 8:00 AM".',
      );
    }
    const checked = checkScheduleRule(rule, now);
    if ("error" in checked) {
      throw new Error(`schedule: ${checked.error}`);
    }
    const after: Schedule = {
      name: scheduleName,
      paused: false,
      rule: checked.rule,
      runsOn: getWorkspaceConfig().deviceId,
    };
    return set(after, `Scheduled this chat.\n${scheduleText(after, now)}`);
  },
  summary:
    "Run this chat again by itself at the times a rule gives, each run a new turn here: set, change, pause, resume or stop its schedule.",
  surfaces: {
    cli: {
      help: SCHEDULE_HELP,
      positional: ["name", "rule"],
      stdin: "rule",
      words: ["chats", "schedule"],
    },
  },
  text: (said) => said,
  where: {
    available: () => getWorkspaceConfig().mayScheduleChats?.() === true,
    roleRefusal: CHATS_ARE_THE_CHATS,
    roles: ["chat"],
  },
});
