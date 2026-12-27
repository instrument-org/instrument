# A low-space warning stayed after its job was gone, and all 6 times it went out were mistakes

**Lesson:** When a new mechanism takes over a job, find the older safeguards built for that job and check what each still protects and how often it has been right.

**Covers:** 2026-08-28 to 2026-12-25.

## What we believed

A model can read only so much text in one request, a limit called its context window. When a long chat filled it, the app reset the chat: it stopped sending the agent's earlier replies, with no summary of them. The person's own messages were kept, up to a size limit, along with a file of notes the agent had written for itself.

So the app warned the agent once 85% of the usable space was full, while it could still write notes. In a check with a real agent, work carried across three resets in a row. That supported the warning and the copied notes together: an agent only told where its notes were left them unread.

Two days later we found that, after a switch of models, the old model's count was being compared with the new model's window. We stopped that from resetting a chat but let it still trigger the warning, because a warning that arrives after the reset is worth nothing. With the notes as the only record of the agent's own work, that was sensible.

## What happened

In October, for some models, the app began clearing old tool results from long requests and, when that was not enough, asking for a summary to continue from. On November 16 this was extended to every model whose window size is known, acting at the same 85% or earlier. That left the warning almost nothing to do, but it stayed for more than five weeks.

On December 24 we fixed one false alarm: a chat was told it had about 54,000 of 367,000 tokens (small pieces of text) left when it had about 178,000, and it stopped to write notes. The next day we counted the warnings in the requests we had on record:

- It went out 6 times in 6,802 requests from 143 chats, and was wrong 6 of 6 times.
- Four used another model's count, the case we had chosen to allow. Two used a count from before old results were cleared, the fault we had just repaired.
- No request with a fresh count from its own model reached 85%.
- A model read 3 of the 6, and all 3 times it went to its notes file in that step.

We removed the warning, along with a test that only the warning could make pass.

## What we would do next time

When adding a mechanism that takes over a job, we would list the safeguards built for the old way and decide on each in the same change. Before repairing a false alarm, we would count how often the alarm had been right.

## What this does not show

- Six warnings is a small number. The count alone would not justify removal; here something else already did the job.
- The commit does not say what period the requests span or whose they were, and the warning may have helped in its first months.
- Two gaps remain: one very large result can fill the window before any summary, and if summaries keep failing, a chat resets without having been asked for notes.
- Neither the November change nor the removal had been tried with a real agent on a long chat when it landed.

## Sources

- `63244d96b1`: the warning, the reset and the copied notes.
- `a142b09b05`: counts from another model stop resetting a chat but still warn.
- `cd3182e1e1`: clearing and summaries for models whose price rises past a certain request size.
- `0abe0187df`: both extended to every model with a known window, and the gap left by one very large result.
- `bac35e0521`: the repair of one false alarm.
- `ee18ca85fa`: the count, the removal and the remaining gap when summaries fail.
- [Context compaction plan](../plans/context-compaction.md): the design, and the notes an agent left unread.
