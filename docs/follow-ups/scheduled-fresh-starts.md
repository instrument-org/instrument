# Whether a scheduled chat starts fresh at the right size

**Status:** open · **Check after:** 2027-02-10 · **Last checked:** never

## What we're waiting to learn

A run of a scheduled chat starts in a fresh window once the one it had has doubled since its first request (`GROWN_LONG_RATIO` in `packages/workspace/src/lib/schedule/fresh-start.ts`). Two was a judgment, not a measurement. It was tried on two invented chats on Claude Haiku 5.5, a daily watch and a weekly slip, where a run mostly found in the chat's record what it had not been carried. On the slip, whose source file had gone since, 6 of 24 runs wrongly told the user that earlier slips were wrong, against 1 of 12 that read the whole history; on the watch it was 4 of 24 against 2 of 12. What real schedules lose at a fresh start, and how often one comes, is not known.

## The signal

- **Lost its place:** a run marked `freshStart` whose reply reports as new what an earlier run reported, drops a correction the person typed, or asks for what the record has.
- **Doubted its own past:** a run marked `freshStart` that told the user an earlier report was wrong or unchecked when it was not.
- **Reused the last run's work:** a run marked `freshStart` that replied without reading its source again.
- **Rare or constant:** a chat of many long runs with no `freshStart` mark at all, or one with a mark on most of its runs.

## Where to look

The `data-contextRollover` parts with `freshStart` in the records of chats that have a schedule, and the reply and commands of the run each is on. Count every run of those chats, and state the misses out of the marked ones.

## What each answer means

- **Lost its place, doubted its past or reused work:** add the run, anonymized, to `packages/workspace/evals/cases/scheduled-fresh-start.ts`, and change what is carried (`lastRunSteps`, `carriedReplyCharacters`) or the notice (`contextRolloverNotice`) against it.
- **Rare:** the chat's tool results are cleared, or its window is summarized, before it doubles. Lower the ratio.
- **Constant:** a single run fills more than what every request opens with. Raise the ratio.
