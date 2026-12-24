# Whether calls to an app wait longer than they need to

**Status:** open · **Check after:** 2027-01-21 · **Last checked:** never

## What we're waiting to learn

Calls to one app, from every chat and task, run eight at a time, and hold for as long as the app asks when it refuses one as too many (`packages/workspace/src/lib/apps/app-pace.ts`). Eight, the 45 seconds a call waits at most, and the 10 seconds assumed when an app names no pause are guesses, made from one app that refused most of a burst of calls. The question is whether they fit the others.

## The signal

- `appWaits` on a `bash` result in a chat's records: the app, how many of the call's app calls waited, the longest wait, and why (`paused` for a refusal, `in-line` for the limit of eight).
- `--no-wait`, `wait=False` or `wait: false` in a command: the agent chose to skip the wait.
- `App call failed: <app> <tool>` in the log beside an `HTTP 429` in the result: the waits were not enough.

## Where to look

The chats of a computer where apps are used every day, and the records in problem reports that mention an app being slow or failing.

## What each answer means

- **`in-line` waits are common and no `paused` ones follow:** eight is too few for that app, so raise it.
- **`paused` waits are common and the calls then go through:** it works as meant. If one app does it in most runs, fewer at a time for that app alone would save the pause.
- **Calls still fail with 429:** read what the app answered. A pause longer than a minute is a quota, which waiting does not help.
- **None of them:** leave it as it is.
