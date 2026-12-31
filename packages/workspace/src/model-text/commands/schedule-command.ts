import { CHAT_VARIABLE } from "../../constants";
import { CHATS_COMMAND } from "./chats-command";

/** The command that schedules a chat, as the agent types it. */
const SCHEDULE = `${CHATS_COMMAND.name} schedule`;

/**
 * What the agent is told in its system information: the schedule is how
 * anything of its runs later.
 */
export const SCHEDULED_CHATS_LINE = `Work of yours can run later here, as a scheduled chat: \`${SCHEDULE}\` (\`--help\` says how) runs this chat or another again by itself at the times a rule gives. A chat has one schedule, so several jobs at different times are several chats, each made with \`${CHATS_COMMAND.name} new --schedule\` when the user asks. "Every weekday at 8, check these pages" is a schedule, never a job on the computer (cron and launchctl stay refused). "On Friday, remind me" can be one too: offer it beside the other places a reminder could go.`;

/** The lines under `instrument chats schedule`'s synopsis. */
export const SCHEDULE_HELP = `<chat> is a chat's id, "$${CHAT_VARIABLE}" for this one, which it also is when
left out. With nothing else, shows the chat's schedule and its next runs;
\`${CHATS_COMMAND.name} list --scheduled\` shows every chat's.
A chat has one schedule, and a new rule replaces it. A paused one stays paused
through a new rule, until --resume, which is for when the user wants its runs
again. Each run is a new turn in the chat that starts from a note saying which
run it is, with the instructions stdin gives: what each run does, kept with the
schedule and changed by giving them again. The user sees the change as a step
with Undo.

  ${SCHEDULE} <chat> '<rule>' [--name "Panthers home games"] <<'EOF'
  <what each run does>
  EOF
  ${SCHEDULE} <chat> --pause | --resume | --stop | --run-now
  ${SCHEDULE} <chat> --skip next | --skip 2026-12-14T08:00:00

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
