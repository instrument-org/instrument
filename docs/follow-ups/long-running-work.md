# Whether work with no step limit ends when it should

**Status:** open · **Check after:** 2027-01-31 · **Last checked:** never

## What we're waiting to learn

A turn has no limit on its steps. In its place, a session at work half an hour after the person last wrote is told the time and how long ago that was, again at one hour, two, four and so on (`packages/workspace/src/lib/time-check.ts`), and a turn whose steps only repeat is told so at three in a row and stopped at five (`packages/workspace/src/lib/repeated-steps.ts`). The evals could show the time notice doing no harm, but not whether it changes what a long task does, since the models finished by themselves with or without it.

## The signal

In chat records, on the session's own messages:

- `data-requestNote` parts of kind `time`. The `status` names the wait (`30m since ...`, `4h since ...`), so the longest one in a session is how long it went.
- `data-requestNote` parts of kind `repeated-steps`, and assistant messages whose error has `repeatedSteps`.

Count turns overall beside each, so a rate can be stated.

## Where to look

The team's own workspaces under `.instrument/chats/`, read-only, and the records offered with any report about a task that ran too long, cost too much or stopped early.

## What each answer means

- **Sessions told at two hours or more, still on what was asked:** working as meant.
- **Sessions told at two hours or more, off on something nobody asked for:** the facts alone are not enough. Try news of the task in the chat when its answer changes before adding instructions to the notice.
- **Replies that mention the notice to the person:** reword it.
- **`repeatedSteps` stops on a turn that was waiting for something:** the ten seconds that marks a call as waiting is too long, or the stop too early.
- **A runaway neither caught:** read what it repeated. Steps that vary in one word are not the same step here.
- **Nothing told at an hour or more:** long work is still too rare to say; move the date.
