import { CHATS_COMMAND } from "./chats-command";

/** The command that schedules a chat, as the agent types it. */
const SCHEDULE = `${CHATS_COMMAND.name} schedule`;

/**
 * What the agent is told on a computer that runs scheduled chats, in its
 * system information: the schedule is how anything of its runs later.
 */
export const SCHEDULED_CHATS_LINE = `Work of yours can run later here, as a scheduled chat: \`${SCHEDULE}\` runs this chat again by itself at the times a rule gives, each run a new turn in this chat. So "every weekday at 8, check these pages" is a schedule on this chat, never a job on the computer (cron and launchctl stay refused). "On Friday, remind me" can be one too: offer it beside the other places a reminder could go. \`${SCHEDULE} --help\` says how.`;

/** The lines under `instrument chats schedule`'s synopsis. */
export const SCHEDULE_HELP = `With no arguments, shows this chat's schedule and its next runs.
Setting one runs this chat by itself at those times, each run a new turn
here that starts from a note saying which run it is; the user sees the
change as a step with Undo. A new rule replaces the schedule.

  ${SCHEDULE} "<name>" '<rule>'     set it; the name shows wherever the chat
                                    shows, in a few words: "Every weekday at
                                    8:00 AM", "Panthers home games"
  ${SCHEDULE} --pause | --resume | --stop

The rule is the recurrence part of a JSCalendar object (RFC 8984), as JSON:
start (the first run, local time, no zone) and timeZone (IANA, the user's),
then any of recurrenceRules, excludedRecurrenceRules and recurrenceOverrides
(a time added, or {"excluded": true} to drop one; {"title": "vs. Tampa Bay"}
names that time's run, the start's included). A rule takes frequency
(yearly to minutely), interval, byDay ([{"day": "fr", "nthOfPeriod": -1}]
is the last Friday), byMonthDay, byMonth ("1" to "12"), byHour, byMinute,
bySetPosition, and count or until.

  {"timeZone": "America/New_York", "start": "2026-12-07T08:00:00",
   "recurrenceRules": [{"frequency": "weekly",
     "byDay": [{"day": "mo"}, {"day": "tu"}, {"day": "we"}, {"day": "th"}, {"day": "fr"}]}]}
  {"timeZone": "America/New_York", "start": "2026-12-13T10:00:00",
   "recurrenceOverrides": {"2026-12-27T10:00:00": {"title": "vs. Atlanta"}}}

Runs come no closer than 5 minutes apart, and one that runs more than once
an hour needs an end (a count or an until); when the user named none, ask
how long. A trigger with no date ("when the playoffs are set") is a
schedule that checks, keeping its own dates up to date.`;
