# A progress count passed its evals and almost never appeared in real chats

**Lesson:** An eval written to invite a behavior shows that a model can do it; count how often the occasion comes up in real chats before building on the result.

**Covers:** November 2 to December 25, 2026.

## What we believed

When the agent runs one command that works through many things, a person watching sees a single line until it ends. A design plan asked for a running count on that line, such as "9 rows added". The question we set out to answer was whether a model would cooperate.

An eval (a scripted job given to a real model, whose work is then checked) answered that. In the version we kept, the model could add an optional label naming what was being counted, and the app did the counting. On three kinds of job, five runs each, Claude Haiku 5.5 gave a label in 14 of 15 runs, and every number shown was right. It cost one optional field, so we built it.

## What happened

The count was added on November 5. On December 25 we counted its use over seven weeks of recorded chats. The label was set on 3 of 6,927 commands, and 1 of 2,911 saved step records held a number. Only 8 commands could have shown a rising number for things they changed, and none of the 8 set the label. We removed it that day.

The main reason was that the occasion was rare. Most long loops ran in the browser, which the count never covered. We infer from the 8 misses that models also skip the label when it applies.

The 14 of 15 was accurate, but it answered a narrower question than the one we needed. The jobs were filing 12 listed bugs, copying 27 bugs between two stand-in apps, and making 40 pictures with thumbnails, each with an obvious thing to count. A fourth job, reading comments on 27 bugs, drew a count in 1 of 5 runs and was left out of the 15. In an earlier version, where the model's script reported the count itself, copying 5 bugs drew none in 3 runs. The job was then enlarged to 27, which drew one in 3 of 3.

The commit that added the feature repeated the 14 of 15 without saying the jobs were written to invite the label.

The plan had named the missing question on November 2: how often would the agent use a script to work in an app? It left the answer to everyday use. We found no count made before the build, and no date set to check afterward.

## What we would do next time

- Look through existing chats for the occasion first: how many commands work through many things, and whether they run where the feature can see them.
- Keep an eval's limits beside its score, including jobs left out and sizes that failed.
- Turn a plan's "watch this" note into a dated check in [follow-ups](../follow-ups/README.md).

## What this does not show

The real chats are one person's, on one computer, and 8 qualifying commands is a small sample. The evals used one model. Nothing here shows whether people would have valued the count had it appeared more often.

## Sources

- `a7f22b3fb7`: the design and its open question, in [the chat transcript plan](../plans/chat-transcript-redesign.md) under rule 8.
- `3c33645063`: the version that was built, citing the 14 of 15.
- `8741fc2842`: the removal, with the counts from real use and where the long loops ran.
- Recorded only in working notes, outside this repository: the results for each eval job, the job that was enlarged, and whose chats were counted. The two trial versions were never merged.
