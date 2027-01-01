import { pick } from "radashi";
import { z } from "zod";

import {
  CHATS_ARE_THE_CHATS,
  CHATS_COMMAND,
} from "../../model-text/commands/chats-command";
import { SCHEDULE_HELP } from "../../model-text/commands/schedule-command";
import { type ChatId } from "../../schemas/chat-id";
import { type Schedule } from "../../schemas/schedule";
import { recordChatChange } from "../chat-changes";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import { chatById } from "../chat/chats";
import { resolveChat } from "../record-folders";
import { changedSchedule, withPause } from "../schedule/change-schedule";
import { checkScheduleRule } from "../schedule/check-schedule";
import { nextRunTimes, overrideKeyOf } from "../schedule/run-times";
import { runTimeWords } from "../schedule/run-time-words";
import { scheduleWords } from "../schedule/schedule-words";
import { runScheduledChatNow } from "../schedule/run-schedules";
import { workspacePlaces } from "../workspace-places";
import {
  computerNamed,
  computerToRunOn,
  otherComputersText,
  runsOnText,
  scheduleOnUsage,
} from "./schedule-on";
import { defineCapability } from "./define";

const NAME = `${CHATS_COMMAND.name} schedule`;

/** How many coming runs the command lists. */
const RUNS_LISTED = 5;

/** How many coming runs `--skip` finds a time among. */
const RUNS_SKIPPABLE = 500;

/** The locale the agent's schedule names are written in, as its times are. */
const LOCALE = "en-US";

/** The schedule as the command shows it: its name, its state, its next runs, its rule and what each run does. */
export async function scheduleText(
  schedule: Schedule,
  nowMs: number,
): Promise<string> {
  const { instructions, name, paused, pausedBy, rule, runsOn } = schedule;
  const runs = nextRunTimes(rule, nowMs, RUNS_LISTED);
  const computer = await runsOnText(runsOn);
  const where = computer === "" ? "" : `\n${computer}`;
  const state = paused
    ? `\nPaused${pausedBy === "person" ? " by the user" : ""}: run times pass without running until it is resumed.`
    : "";
  const next =
    runs.length === 0
      ? "\nNo run is left."
      : `\nNext runs:\n${runs.map((ms) => `  ${runTimeWords(ms, rule.timeZone)}`).join("\n")}`;
  const each = instructions === undefined ? "" : `\nEach run:\n${instructions}`;
  return `${name}${state}${where}${next}\nRule: ${JSON.stringify(rule)}${each}`;
}

/**
 * A schedule for a rule as the agent wrote it, run by this computer unless
 * another is given: named for its times where it was given no name. Throws
 * why a rule is refused.
 */
export function newSchedule({
  instructions,
  name,
  nowMs,
  rule,
  runsOn = workspacePlaces().deviceId,
}: {
  instructions?: string | undefined;
  name?: string | undefined;
  nowMs: number;
  rule: string;
  runsOn?: Schedule["runsOn"] | undefined;
}): Schedule {
  const checked = checkScheduleRule(rule, nowMs);
  if ("error" in checked) {
    throw new Error(`schedule: ${checked.error}`);
  }
  return {
    ...(instructions === undefined ? {} : { instructions }),
    name: name ?? scheduleWords(checked.rule, LOCALE),
    paused: false,
    rule: checked.rule,
    runsOn,
  };
}

/** Words that, given alone, ask to see the schedule. */
const SHOW_WORDS = new Set(["list", "show", "status"]);

/**
 * The input with a subcommand typed where the chat goes (`schedule list`,
 * `schedule stop`), or a rule alone, read as what it asks for of this chat.
 */
function withSubcommandRead<
  T extends { chat?: string | undefined; rule?: string | undefined },
>(input: T): T {
  const { chat, rule } = input;
  if (chat === undefined || rule !== undefined) {
    return input;
  }
  if (chat.startsWith("{")) {
    return { ...input, chat: undefined, rule: chat };
  }
  if (SHOW_WORDS.has(chat)) {
    return { ...input, chat: undefined };
  }
  return chat === "pause" || chat === "resume" || chat === "stop"
    ? { ...input, chat: undefined, [chat]: true }
    : input;
}

/** The run time `--skip` names: the next one, or a coming one by its local time. */
function runToSkip({ rule }: Schedule, named: string, nowMs: number): number {
  const runs = nextRunTimes(rule, nowMs, RUNS_SKIPPABLE);
  const wanted = named.trim();
  const whole = /T\d{2}:\d{2}$/.test(wanted) ? `${wanted}:00` : wanted;
  const found =
    wanted === "next"
      ? runs[0]
      : runs.find((ms) => overrideKeyOf(ms, rule.timeZone) === whole);
  if (found === undefined) {
    const coming = runs
      .slice(0, RUNS_LISTED)
      .map((ms) => overrideKeyOf(ms, rule.timeZone));
    throw new Error(
      coming.length === 0
        ? "schedule: no run is left to skip."
        : `schedule: no run at "${named}". --skip takes next, or a run's local time: ${coming.join(", ")}.`,
    );
  }
  return found;
}

/** Starts a run of a chat's schedule now, or throws why none started. */
async function runNow(
  chatId: ChatId,
  { archived, schedule }: { archived: boolean; schedule: Schedule },
  isThisChat: boolean,
): Promise<string> {
  if (isThisChat) {
    throw new Error(
      "schedule: this chat is working on your reply, so no run can start in it. Do what a run does here instead.",
    );
  }
  if (archived) {
    throw new Error(
      `schedule: ${chatId} is archived, and an archived chat runs nothing.`,
    );
  }
  if (schedule.runsOn !== workspacePlaces().deviceId) {
    throw new Error(
      `schedule: ${chatId} runs on ${await computerNamed(schedule.runsOn)}, so a run starts only there.`,
    );
  }
  const started = await runScheduledChatNow(chatId);
  if (!started) {
    throw new Error(
      `schedule: no run started: ${chatId} is already working, or a run of it is under way.`,
    );
  }
  return `Started a run of ${chatId}: ${schedule.name}. Its next runs stay as they were.`;
}

export const chatsSchedule = defineCapability({
  input: z.object({
    chat: z.string().trim().min(1).optional(),
    rule: z.string().optional(),
    instructions: z.string().optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'what the schedule is called where it shows, in a few words; its times ("Every Monday at 9:00 AM") when left out',
      ),
    on: z.string().trim().min(1).optional(),
    pause: z.boolean().default(false).describe("stop runs until resumed"),
    resume: z.boolean().default(false).describe("let a paused schedule run"),
    runNow: z
      .boolean()
      .default(false)
      .describe("start a run now, leaving the next run as it was"),
    skip: z
      .string()
      .optional()
      .describe("drop one run: next, or its local time (2027-01-04T09:00:00)"),
    stop: z.boolean().default(false).describe("take the schedule off the chat"),
  }),
  name: "chats.schedule",
  output: z.string(),
  async run(input, ctx) {
    const given = withSubcommandRead(input);
    const { name, pause, resume, rule, skip, stop } = given;
    const instructions = given.instructions?.trim() || undefined;
    const now = Date.now();
    const named = given.chat ?? ctx.chatId;
    const chatId = resolveChat(named);
    const chat = chatId && (await chatById(ctx.services.workspace, chatId));
    if (!chat) {
      throw new Error(
        `schedule: no chat with the id ${named}. ${CHATS_COMMAND.name} list names them, and this chat is ${ctx.chatId}. A schedule's name goes in --name.`,
      );
    }
    const isThisChat = chat.id === ctx.chatId;
    const which = isThisChat ? "this chat" : `${chat.id} ("${chat.title}")`;
    const asked = [
      pause,
      resume,
      stop,
      given.runNow,
      skip !== undefined,
      rule !== undefined,
    ].filter(Boolean);
    const edits =
      name !== undefined ||
      instructions !== undefined ||
      given.on !== undefined;
    if (asked.length > 1 || (edits && rule === undefined && asked.length > 0)) {
      throw new Error(
        "schedule: give a rule (with its --name and instructions), --pause, --resume, --skip, --run-now or --stop, one at a time.",
      );
    }
    const runsOn =
      given.on === undefined ? undefined : await computerToRunOn(given.on);
    const read = await chatSchedule(chat.id);
    const had = read?.schedule ?? null;
    const set = async (after: null | Schedule, said: string) => {
      const written = await setChatSchedule(chat.id, after);
      if (written.isErr()) {
        throw new Error(`schedule: ${written.error.message}`);
      }
      recordChatChange({
        after,
        before: had,
        chat: chat.id,
        field: "schedule",
      });
      const idle =
        after !== null && chat.archived
          ? "\nThe chat is archived, so nothing runs until it is unarchived."
          : "";
      return after === null
        ? said
        : `${said}\n${await scheduleText(after, now)}${idle}`;
    };
    if (rule !== undefined) {
      const made = newSchedule({
        instructions: instructions ?? had?.instructions,
        // A name that only said the old times would be wrong of the new ones.
        name:
          name ??
          (had && had.name !== scheduleWords(had.rule, LOCALE)
            ? had.name
            : undefined),
        nowMs: now,
        rule,
        runsOn: runsOn ?? had?.runsOn,
      });
      const after: Schedule = {
        ...made,
        ...(had?.paused && pick(had, ["paused", "pausedBy"])),
      };
      return set(
        after,
        had === null
          ? `Scheduled ${which}.${runsOn === undefined ? await otherComputersText(chat.id) : ""}`
          : `Scheduled ${which}, in place of its schedule "${had.name}" (rule: ${JSON.stringify(had.rule)}).${had.paused ? " It is still paused." : ""}`,
      );
    }
    if (read === undefined || had === null) {
      if (edits) {
        throw new Error(
          `schedule: ${which} has no schedule, and a new one needs a rule: ${NAME} <chat> '<rule>'. --help says how.`,
        );
      }
      if (asked.length > 0) {
        throw new Error(`schedule: ${which} has no schedule.`);
      }
      return isThisChat
        ? "This chat has no schedule."
        : `${chat.id} has no schedule: ${chat.title}`;
    }
    if (given.runNow) {
      return runNow(chat.id, read, isThisChat);
    }
    if (stop) {
      return set(null, `Stopped scheduling ${which}: ${had.name}`);
    }
    if (skip !== undefined) {
      const at = runToSkip(had, skip, now);
      return set(
        changedSchedule(had, { at, kind: "skip" }),
        `Skipped the run of ${which} due ${runTimeWords(at, had.rule.timeZone)}.`,
      );
    }
    if (pause || resume) {
      if (had.paused === pause) {
        return `The schedule of ${which} is already ${pause ? "paused" : "running"}.`;
      }
      return set(
        withPause(had, pause),
        `${pause ? "Paused" : "Resumed"} the schedule of ${which}.`,
      );
    }
    if (edits) {
      return set(
        {
          ...had,
          ...(instructions !== undefined && { instructions }),
          ...(name !== undefined && { name }),
          ...(runsOn !== undefined && { runsOn }),
        },
        `Changed the schedule of ${which}.`,
      );
    }
    return scheduleText(had, now);
  },
  summary:
    "Run a chat again by itself at the times a rule gives, each run a new turn in it: show, set, change, pause, resume or stop its schedule, skip a run, or start one now.",
  surfaces: {
    cli: {
      flagNames: { runNow: "run-now" },
      help: SCHEDULE_HELP,
      positional: ["chat", "rule"],
      sometimes: { fields: ["on"], usage: scheduleOnUsage },
      stdin: "instructions",
      words: ["chats", "schedule"],
    },
  },
  text: (said) => said,
  where: {
    roleRefusal: CHATS_ARE_THE_CHATS,
    roles: ["chat"],
  },
});
