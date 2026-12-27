# We kept a note that made the agent chatter after three rounds of tests that never removed it

**Lesson:** Before keeping an instruction, or clearing it of a side effect, run the job without it and score the whole job as well as the behavior the instruction asks for.

**Covers:** 2026-10-07 to 2026-12-11

## What we believed

When a person's message set the model to work, the app added a hidden note, the last thing the model read, asking for one sentence before the first tool call (a command, a file read). We believed the note made the model speak first, and that its commentary between later calls was its own habit.

The first half was well supported. In October, on Claude Haiku 5.5, the note cut the median wait for the first words from 6.8 seconds to 1.7. A November recheck found an opening sentence in 13 of 15 first replies with the note and 1 of 15 without, with pass rates and tokens unmoved.

The second half rested on three rounds of rewording in November. The last took a shopping job from 25 lines between calls to 23, each over 3 runs, and its commit called them "the model's own habit".

## What happened

Every version in those rounds carried the note, so none could show whether it was the cause. October's results held a clue: of Haiku's replies that used a tool, 12 of 126 showed more than two messages with the note and 1 of 125 without.

In December, after a real chat read as chatty (recorded only in working notes), we ran Haiku 5.5 with and without the note, six times each on five prompts. Four needed several calls, and two of those built web pages:

| | With the note | Without it |
| --- | --- | --- |
| Lines between calls, per run | 3 to 21 | at most 1 in 18 of 24 runs |
| Page instructions loaded within two calls | 5 of 12 | 12 of 12 |
| Page layout check run | 6 of 12 | 10 of 12 |

We removed the note and kept a similar line already in the main prompt. That gave up most opening sentences: 5 of 24 runs had one, against 24 of 24.

An earlier comparison, at three runs each, had said removal cost two to four times the tokens, which did not hold at six. Working notes say it had also removed the main prompt's line, so it tested two changes at once.

A second note, asking the agent to save what a job taught it, first saved in 6 of 6 runs where it should and 0 of 6 where it should not. Those last six were only a recipe and a Word document. The next day it saved too eagerly in a real chat, and in 3 of 3 runs of a test shaped like that chat.

## What we would do next time

- Include a version with the suspected instruction removed, and change one thing per version.
- Count side effects on jobs like the ones people bring, and reread older results for them.

## What this does not show

- The December numbers are from one model, never run in the app. In October a second model, GPT-6 Luna, showed little difference: 7 of 120 replies with the note, 6 of 121 without.
- Every page passed its final check either way, so this does not show better pages.
- Why the note affected later calls was not established. Our guess is that being read last gave it more weight.
- The note was not the only cause: 6 of 24 runs without it wrote 2 to 19 lines.

## Sources

- `3eb539973f` keeps the note and blames the model's habit; `9411d6f3e8` and `c127da42ba` are the earlier rewording rounds.
- `373d3f0171` removes the note, with the December numbers.
- `071936aadb` adds the note about saving, and `5093faa421` rewords it after the real chat.
- [One agent that forks](../decisions/2026-10-07-one-agent-that-forks.md): the October table, the November recheck and the December result.
- [Haiku narrates between tool calls](../findings/haiku-narrates-between-calls.md): the rewording rounds and what remained after the removal.
- [A site recipe saved as a skill carries over](../findings/site-recipes-carry-over-as-skills.md): the saving tests.
