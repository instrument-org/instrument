# Opus 5.6 narrates between tool calls, whatever it is told of the view

Claude Opus 5.6 writes a line or two before most of its later tool calls: what it found and what it does next. In the transcript each is a paragraph at a reply's size, and the call after it starts another activity row, so a long turn is a tall stack until it folds. Telling the model how that looks does not change how often it writes.

**What was seen.** In one person's chats from November and December 2026, tasks left out, the share of tool-calling steps after a turn's first that also wrote to the user was 0 to 5% on GPT-6.x, 24% on Sonnet 5.5 (73 of 301), 36% on Opus 5.5 (53 of 147) and 59% on Opus 5.6 (458 of 782). The jobs differed, so this is not a controlled comparison. Anthropic documents the lines as [progress updates](https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates), which its newer models write between calls, and suggests showing them as a status line. Claude Code adds no instruction asking for them.

**What was tried.** Opus 5.6 through the Claude account on 2026-12-30. The job (`chat-view-studio-page`) works out why a pottery studio stopped making money and makes a page of it. Counts are steps with a line, of the steps after the first call, two or three runs each:

| What the model was sent | Where | Steps with a line |
| --- | --- | --- |
| The prompt as it stands | | 6 of 8 |
| Three sentences on the live line, the stacked words and the fold | system prompt | 7 of 12 |
| The same as a section, or as a text drawing of the chat | system prompt | 7 of 8, 6 of 9 |
| Labels described as what the user sees live | tool schema | 6 of 9 |
| "Write between calls only when something needs the user or changes the plan" | system prompt | 6 of 9 |
| "Write nothing to the user until your last message" | system prompt | 11 of 14 |
| A text picture of the user's screen as it stood | a note read last, every step | 6 of 11 |
| The facts of the view, in full or in two sentences | a note read last, every step | 10 of 15, 9 of 14 |
| The facts, and which messages are worth interrupting for | a note read last, every step | 11 of 15 |
| "Write nothing to the user before your next tool call" | a note read last, every step | 0 of 14 |

Every run in the table gave all four reasons in its last message. The ban that worked also silenced both runs where the user had asked to be told what it was finding (`chat-view-keep-me-posted`), so it was not kept.

**What it means.** The model has the picture and still finds the lines worth writing, and most of them are: a finding, a figure, what comes next. Only a flat ban, read last, stops them, and it stops the ones a person asked for too. What is left to change is how much room the transcript gives them while a turn works.

**What this does not show.** Few runs per row, one model, its default effort. It rules out a large effect of the wording, not a small one.

Related: [Haiku narrates between tool calls](haiku-narrates-between-calls.md), where a note asking for an opening line was the cause.
