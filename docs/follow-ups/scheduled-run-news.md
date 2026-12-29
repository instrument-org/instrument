# Whether scheduled runs notify only when they have news

**Status:** open · **Check after:** 2027-01-26 · **Last checked:** never

## What we're waiting to learn

After each scheduled run, one check on the chat's own model says whether a finished run has something the person asked to hear of (`scheduledRunEnd` in `packages/workspace/src/lib/schedule/run-verdict.ts`). A run with nothing new sends no notification unless the setting is Always. The wording was tried on 50 invented runs only: Claude Opus 5.6 sorted all of them as a person had, and Claude Haiku 5.5 46, its 4 misses each notifying of a run that had nothing new. Neither kept quiet about one with news. What real schedules do to it is not known.

## The signal

- **Kept quiet about news:** a run logged `run ended done, nothing new` whose reply has what the person asked to be told. This is the costly miss, since only the chat's unread mark says anything.
- **Told of nothing:** a run logged `run ended done` whose reply says nothing changed. A chat that does it at most runs has lost the point of the check.
- **No answer:** `run ended with no verdict`, which notifies. More than a few in a hundred runs says the check fails or its answer is not in the form asked for.

## Where to look

The `[schedules]` lines of the diagnostic log give each run's end by its chat, and the chat's own records its reply. Count every run the log names, and state the misses out of that number.

## What each answer means

- **Quiet about news:** add the run, anonymized, to `packages/workspace/evals/cases/scheduled-runs.ts`, and change the wording against it. If the reply's end alone left the news out, give the check more of the reply (`REPLY_MAX`).
- **Told of nothing:** the same, unless the model is a small one and the misses are ones a person could argue for.
- **No answer:** read the answers' last lines and widen `readRunEnd`, or raise the time the check may take.
