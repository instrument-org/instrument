# Whether agent-browser's daemon ever fails a check sent over its socket

**Status:** open · **Check after:** 2027-01-20, or at the next agent-browser upgrade · **Last checked:** never

## What we're waiting to learn

The workspace sends its own checks around the agent's browser commands to agent-browser's daemon over a socket upstream does not document (`runCheck` in `agent-browser-checks.ts`). A check that fails there only costs the agent something it would have been told, such as the page after a click, so nothing on screen shows it. The unit tests read answers recorded from the installed release. We want to know whether real use, on Windows above all, sees an answer they do not cover.

## The signal

- `agent-browser's daemon gave an answer of another shape to <action>`: the check's schema refuses something the daemon really sends.
- `agent-browser's daemon gave no answer to <action>`: the daemon ended, or took longer than 30 seconds, with the check in hand.

Each is reported once per action in a run of the app, so the count is of app runs, not of checks. A check nobody waits for any more (a stopped chat, a page still loading at the wait's limit) is not reported. Neither line is good news.

## Where to look

PostHog Error Tracking, by message, with the platform and app version of each.

## What each answer means

- **Neither shows up:** close this.
- **Another shape:** read the action's schema against what the daemon sends for it (`RECORDED_CHECKS`), widen the schema, and add the page that brings it out to the recording.
- **No answer, on one platform:** look at how that platform's daemon is reached (`agent-browser-socket.ts`) and at what ends it.
- **No answer, rare and everywhere:** the daemon was closed or crashed under a running command. Leave it, unless it comes with reports of an agent that cannot see its page.
