# Twenty-six test prompts told the model to work in the background, so they could not show whether it would choose to

**Lesson:** Write a test prompt the way a user would ask, because one that names the mechanism leaves open whether the model would choose it unprompted.

**Covers:** 2026-10-07 to 2026-11-03

## What we believed

In Instrument the model in a chat can do a job itself or start a "task", a copy of itself that works in the background while the chat stays free. In October we tested that design with evals, scripted chats run against real models and scored on the result. Eight of those scripts were multi-turn conversations that the decision doc says "exercise the design end to end". Run together with one older case, they passed 35 of 36 runs across Haiku 5.5 and gpt-6-luna. That was easy to read as proof that models hand work off well, though this is our inference; the doc does not state it.

One doubt was on record: the same doc notes that Haiku kept a five-minute script in the chat in every trial.

## What happened

In November we reread the prompts and judged that a user would not ask for work "in the background", since choosing where work runs is the app's job. Twenty-six prompts did ask, including five of the eight conversations above. Some opened with "Start a background task for this, please".

We rewrote them as plain requests and reran 25 cases on Haiku 5.5, three trials each. Haiku started a task in 1 of 75 runs. Most cases scored on what the user received still passed all three trials, with two exceptions at 2 of 3 and 1 of 3. The cases that examine a task's own behavior failed all three trials at their first check, because Haiku had kept the work in the chat and left no task to examine.

The suite had been mixing two questions: whether a model chooses to start a task, and whether tasks work once started. We first rejected having the test program start the task, since that skips the model's decision. About an hour later we did it for the second question only, because Haiku had kept even three-minute scripts in the chat. Cases scored on the user's result still leave the choice to the model. Of the 14 cases where the test program starts the task, 11 passed all three trials.

## What we would do next time

- Read each test prompt and ask whether a user would type it. If it names an internal mechanism, reword it.
- Score "does the model choose this?" and "does it work once chosen?" in separate cases, and have the test program make the choice in the second kind.

## What this does not show

- How much the wording alone mattered. The rewrite also changed some jobs into slow scripts and loosened some checks, the app itself had changed since October, and the sources give no matching count of tasks Haiku started with the old prompts.
- How users really phrase requests. That nobody asks for background work was a judgment, and we did not count it.
- How gpt-6-luna responds to the plain prompts, which were rerun only on Haiku.
- That Haiku chooses badly. Its results usually passed.

## Sources

- `9246405550`: adds the multi-turn scenarios.
- `3e08023c98`: rewrites the prompts and records the 75 runs.
- `b17a662613`: has the test program start the task where the task itself is being tested.
- [The decision to use one agent that starts copies of itself](../decisions/2026-10-07-one-agent-that-forks.md), with the October results and what was still open.
