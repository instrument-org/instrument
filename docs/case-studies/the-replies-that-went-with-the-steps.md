# We ruled out keeping recent turns for their size, and lost the agent's own replies with them

**Lesson:** When an option is ruled out for what it costs, measure its parts, because the part worth having may be a small share of the cost.

**Covers:** 2026-08-28 to 2026-12-29

## What we believed

When a chat outgrows its context window, the agent goes on in a fresh one. From August that window had the user's messages word for word, a summary the agent wrote, and none of the agent's own turns. We took the shape from Codex. It is simple, and it cannot separate a tool call from its result, which every provider rejects.

In November we compared it with other agents again. Pi and OpenCode keep the newest turns as they were. We turned that down: "inside a 100K step it means summarizing more often". That was right about whole turns, which are mostly what commands and pages returned.

Nobody asked what the replies alone would cost. The commit names whole turns as the only alternative, and the summary was there to say what the replies had said.

## What happened

In December a user answered something the agent had told them before a cut, and the agent no longer knew what it had said. Eight chats on one computer had been through a cut. We read the first messages after six of the cuts, in four of the chats, and this was the one that visibly went wrong.

In that chat, everything the agent had said to the user came to about 16,000 characters, some 4,000 tokens. The fresh window started at 59,000 tokens. The largest of the eight had about 30,500 characters of final replies.

We looked at ten other agents. Seven keep some of the agent's own words after a cut.

Then we tested it on Claude Haiku 5.5: the agent suggests three titles, the chat is cut, and the user asks about "the third title". The summary says that titles were suggested and does not list them. With its replies carried, it answered correctly in 6 of 6 runs. Without them it was 0 of 6. The reply was in the chat's record, which it is told to search, but it searched for the user's words, "title" and "back cover", which the reply did not contain, and then told the user the text was gone.

## What we would do next time

- Before ruling something out for its size, measure what each part of it takes.
- When copying a design, compare it with several others, and ask what each does for the person as well as for the request.
- Test a cut with a message that points back at a reply. Our tests asked for facts from files and commands, which the summary is told to keep.

## What this does not show

- How often this happened. It is one visible failure in six cuts that we read, on one person's computer.
- That Codex is wrong to drop them. Its chats are about code, where the files say what was done.
- How the change does on other models, or on a summary that lists what was offered. The test's summary was written to leave it out.

## Sources

- `63244d96b1`: the first version. `5e9e8e8b80`: the rejection, in its `Rejected:` lines.
- `37a8f61837`: the agent's last step carried across, for the same kind of loss.
- [Context compaction](../plans/context-compaction.md): the survey of other agents and the current shape.
- `packages/workspace/evals/cases/own-record.ts`, `own-reply-picked-from`: the test.
